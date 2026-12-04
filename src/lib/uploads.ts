import type { Env } from '../env';

/**
 * 站内图片存储（Cloudflare R2）
 *
 * 与 imgbed.ts 的区别：那个是外部图床（需要别人的认证码），这个是本站自己的
 * R2 bucket，不依赖任何第三方。
 *
 * 关键取舍：
 *   - 不开 r2.dev 公开访问，图片一律经 Worker 的 /media/:key 读出。多一层 Worker
 *     调用，但换来可控的缓存头、可按 key 下线单张图、以及不给 bucket 暴露公共域名。
 *   - 对象键随机生成，不用原始文件名：避免路径可猜和同名覆盖，也避免文件名里
 *     混入奇怪字符。
 *   - 只接受 jpg / png / webp / gif，单张 ≤ 5MB。
 */

export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const UPLOAD_MAX_MB = 5;
/** 每人每天的图片配额 */
export const UPLOAD_DAILY_QUOTA = 20;

export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function uploadsEnabled(env: Env): boolean {
  return !!env.UPLOADS;
}

/** 扩展名 → MIME，读取时用；只列允许的四种，避免响应一个不该出现的类型 */
const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** 随机对象键：按年月分目录，便于以后按前缀批量清理 */
export function makeObjectKey(ext: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}/${mm}/${rand}.${ext}`;
}

/** 校验对象键形状，防止路径穿越之类的怪输入进到 R2 查询 */
export function isValidObjectKey(key: string): boolean {
  return /^\d{4}\/\d{2}\/[0-9a-f]{16,32}\.(jpg|png|webp|gif)$/.test(key);
}

export function mimeForKey(key: string): string {
  const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

/** 从文件头识别真实类型，不信任客户端给的 Content-Type */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  // GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** 读取 PNG / GIF / JPEG / WebP 的宽高，拿不到就返回 null（不阻断上传） */
export function imageSize(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (mime === 'image/png' && bytes.length >= 24) {
      // IHDR 紧跟 8 字节签名 + 4 字节长度 + 4 字节类型
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (mime === 'image/gif' && bytes.length >= 10) {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (mime === 'image/jpeg') {
      // 扫段找 SOF0/1/2
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = bytes[i + 1];
        const len = view.getUint16(i + 2);
        if (marker >= 0xc0 && marker <= 0xc3) {
          return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
        }
        i += 2 + len;
      }
      return null;
    }
    if (mime === 'image/webp' && bytes.length >= 30) {
      // VP8X 扩展格式
      if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58) {
        const w = 1 + ((bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) & 0xffffff);
        const h = 1 + ((bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) & 0xffffff);
        return { width: w, height: h };
      }
      // VP8 / VP8L 简单格式：宽高在 26/28 附近，读不出来就算了
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

/* ------------------------------------------------------------------ EXIF 剥离 */

/**
 * 移除图片里的元数据（EXIF / XMP / GPS / 注释）。
 *
 * 手机拍的照片常带拍摄地点、设备型号甚至序列号，直接公开是对上传者的隐私泄露。
 * 这里只做「丢段 / 丢块」，不重新编码像素：
 *   - JPEG：按 marker 遍历，丢掉 APPn（除了 JFIF 的 APP0 和 ICC 的 APP2 —— 丢了会变色）
 *     以及 COM 注释段；像素数据原样保留，所以画质无损。
 *   - PNG：丢掉 eXIf / tEXt / zTXt / iTXt，保留 IHDR/IDAT/PLTE/tRNS 等渲染必需块。
 *   - WebP：丢掉 EXIF / XMP 块。
 *   - GIF：本来就没有 EXIF，原样返回。
 *
 * 不引第三方库：解析只需要读段的长度，几十行就够了，也避免把 wasm 打进 Worker。
 */
export function stripImageMetadata(bytes: Uint8Array, mime: string): Uint8Array {
  try {
    if (mime === 'image/jpeg') return stripJpeg(bytes);
    if (mime === 'image/png') return stripPng(bytes);
    if (mime === 'image/webp') return stripWebp(bytes);
  } catch {
    // 解析失败就返回原图，宁可带元数据也不要让上传失败
  }
  return bytes;
}

/** JPEG：保留 SOI + 除 APPn(1..15)/COM 以外的段 + 扫描数据 */
function stripJpeg(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;

  const chunks: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let i = 2;
  let removed = 0;

  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) break; // 不是段结构，原样收尾
    const marker = bytes[i + 1];
    // 无长度的标记（RSTn / TEM / 填充的 0xFF）
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    // SOS 之后是压缩数据，直接连同剩余全部内容收尾
    if (marker === 0xda) {
      chunks.push(bytes.subarray(i));
      i = bytes.length;
      break;
    }

    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) break;
    const segEnd = i + 2 + len;
    if (segEnd > bytes.length) break;

    // APP1(EXIF/XMP) / APP3..APP15 / COM 一律丢弃；APP0(JFIF) 与 APP2(ICC) 保留
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = marker === 0xfe ? false : !isApp || marker === 0xe0 || marker === 0xe2;
    if (keep) chunks.push(bytes.subarray(i, segEnd));
    else removed++;
    i = segEnd;
  }

  if (!removed) return bytes;
  return concatChunks(chunks);
}

/** PNG：丢弃 eXIf / tEXt / zTXt / iTXt 块 */
function stripPng(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) return bytes;
  const chunks: Uint8Array[] = [bytes.subarray(0, 8)]; // 签名
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 8;
  let removed = 0;

  while (i + 12 <= bytes.length) {
    const len = view.getUint32(i);
    const typeEnd = i + 8;
    if (typeEnd > bytes.length) break;
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const total = 12 + len;
    if (i + total > bytes.length) break;

    const drop = type === 'eXIf' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt';
    if (drop) removed++;
    else chunks.push(bytes.subarray(i, i + total));

    i += total;
    if (type === 'IEND') break;
  }

  if (!removed) return bytes;
  return concatChunks(chunks);
}

/** WebP：RIFF 容器里丢掉 EXIF / XMP 块，并修正文件头长度 */
function stripWebp(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keep: Uint8Array[] = [];
  let i = 12; // 跳过 RIFF....WEBP
  let removed = 0;

  while (i + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    const size = view.getUint32(i + 4, true);
    const padded = size + (size & 1);
    const end = i + 8 + padded;
    if (end > bytes.length) break;
    if (fourcc === 'EXIF' || fourcc === 'XMP ') removed++;
    else keep.push(bytes.subarray(i, end));
    i = end;
  }

  if (!removed) return bytes;

  const body = concatChunks(keep);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.subarray(0, 4), 0); // 'RIFF'
  new DataView(out.buffer).setUint32(4, 4 + body.length, true); // 文件长度 - 8
  out.set(bytes.subarray(8, 12), 8); // 'WEBP'
  out.set(body, 12);
  return out;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** 判断是否还残留 EXIF（用于测试与排查，不参与上传逻辑） */
export function hasExif(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') return indexOfAscii(bytes, 'Exif') >= 0;
  if (mime === 'image/png') return indexOfAscii(bytes, 'eXIf') >= 0;
  if (mime === 'image/webp') return indexOfAscii(bytes, 'EXIF') >= 0;
  return false;
}

function indexOfAscii(bytes: Uint8Array, needle: string): number {
  const target = Array.from(needle, (c) => c.charCodeAt(0));
  outer: for (let i = 0; i <= bytes.length - target.length; i++) {
    for (let j = 0; j < target.length; j++) {
      if (bytes[i + j] !== target[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/* ------------------------------------------------------------------ 单帖图片上限 */

/** 一个帖子（主题首楼或回复）最多引用几张图片 */
export const MAX_IMAGES_PER_POST = 10;

/** 统计 Markdown 里的图片数量（含站内 /media 与外部链接） */
export function countMarkdownImages(markdown: string): number {
  const re = /!\[[^\]]*\]\([^)\s]+\)/g;
  return (markdown.match(re) || []).length;
}

/* ------------------------------------------------------------------ 引用清理 */

/** 从 Markdown 正文里提取站内图片的 R2 对象键 */
export function extractMediaKeys(markdown: string): string[] {
  const keys = new Set<string>();
  const re = /!\[[^\]]*\]\(\/media\/(\d{4}\/\d{2}\/[0-9a-f]{16,32}\.(?:jpg|png|webp|gif))\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown))) keys.add(m[1]);
  return [...keys];
}
