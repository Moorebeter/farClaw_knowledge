---
name: "kb-connector"
description: "Direct knowledge base search interface - bypasses chat/dialogue, returns raw search results from KB index."
---

# Knowledge Base Search Connector

**核心定位**：**直接搜索接口**，**不经过对话处理**，**返回原始索引结果**

## 使用场景

- **用户要求直接搜索知识库索引**（不经过LLM对话处理）
- **需要原始搜索结果**（文档片段、来源、评分）
- **绕过对话接口**，**直接对接搜索API**

## 关键接口（仅搜索）

Base URL: `http://10.18.61.35:47861`

- **`POST /knowledge_base/search_docs`** ⭐ **核心搜索接口**
- `GET /knowledge_base/list_knowledge_bases` （列出可用知识库）
- `GET /knowledge_base/list_files` （列出知识库文件）

## 搜索接口参数

```json
{
  "query": "搜索关键词",
  "knowledge_base_name": "知识库名称",
  "user_name": "1234",
  "search_type": "mix",        // mix: 混合搜索, vector: 向量搜索, keyword: 关键词搜索
  "top_k": 3,                  // 返回结果数量
  "score_threshold": 0.55,   // 最低相似度阈值
  "file_name": "",            // 指定文件名（可选）
  "metadata": {}              // 元数据过滤（可选）
}
```

## 执行规则

1. **只使用search_docs接口**，**永不调用knowledge_base_chat**
2. **直接返回原始搜索结果**，**不做任何LLM处理或总结**
3. **保留所有来源信息**（文件名、片段、评分）
4. **错误处理**：返回具体错误信息，不尝试重试或降级

## 输出格式（搜索结果）

```
【搜索参数】
- 知识库: {knowledge_base_name}
- 查询: {query}
- 搜索类型: {search_type}
- 结果数量: {top_k}
- 相似度阈值: {score_threshold}

【搜索结果】（共N条）

结果1:
- 文件: {file_name}
- 片段: {content_snippet}
- 相似度: {score}
- 位置: {page/position}

结果2:
...

【统计】
- 总匹配: {total}
- 返回: {returned}
- 用时: {time_ms}ms
```
