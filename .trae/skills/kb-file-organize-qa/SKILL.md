---
name: "kb-file-organize-qa"
description: "Organizes files under a directory into an index and answers questions with file provenance. Invoke when user asks for file整理/索引或带溯源问答."
---

# File Organize & QA

This skill handles two tasks:

1. Organize files under a directory and build an index.
2. Answer questions by searching files or databases with explicit provenance.

## When To Use

- The user asks to整理/分类 a directory, or to build an index.
- The user asks for Q&A that must show thought process and file sources.

## Task A: Directory Organize & Index

Steps:
1. Ask for the target directory if not provided.
2. Scan files and infer categories by content and file type.
3. Create a Markdown index with categories, filenames, and short summaries.
4. Return the index path and summary stats.

## Task B: Provenance Q&A

Steps:
1. Parse the question and decide whether to query files or a knowledge base.
2. Retrieve relevant content.
3. Provide answer with explicit sources.

## Output Format (For Q&A)

【思考过程】
1. 关键词与范围
2. 检索策略（文件/知识库）
3. 关联文件或数据源

【回答】
（清晰中文回答，可用 Markdown）

【参考来源】
- 文件名 / 数据源

## Notes

- If no files or sources are found, say “未找到相关文档”.
- Do not fabricate sources.
