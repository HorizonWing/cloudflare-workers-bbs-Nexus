# Backend Development Guidelines

> Best practices for backend development in this project.

---

## Overview

This directory contains guidelines for backend development. Fill in each file with your project's specific conventions.

---

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | Module organization and file layout | To fill |
| [Front/Back-office Boundary](./front-back-office-boundary.md) | 前台只放作者自助操作；站务动作只能在 /admin | Done |
| [Database Guidelines](./database-guidelines.md) | ORM patterns, queries, migrations | To fill |
| [Markdown Rendering](./markdown-rendering.md) | renderMarkdown（marked + sanitize）/ renderer_version 自愈 / 摘要清理 / 表格契约 | Done |
| [Anti-bot & Turnstile](./anti-bot-and-turnstile.md) | 分层防护、读路径必须匿名、Turnstile 接入写法与测试密钥 | Done |
| [Error Handling](./error-handling.md) | Error types, handling strategies | To fill |
| [Quality Guidelines](./quality-guidelines.md) | Code standards, forbidden patterns | To fill |
| [Logging Guidelines](./logging-guidelines.md) | Structured logging, log levels | To fill |

---

## How to Fill These Guidelines

For each guideline file:

1. Document your project's **actual conventions** (not ideals)
2. Include **code examples** from your codebase
3. List **forbidden patterns** and why
4. Add **common mistakes** your team has made

The goal is to help AI assistants and new team members understand how YOUR project works.

---

**Language**: All documentation should be written in **English**.
