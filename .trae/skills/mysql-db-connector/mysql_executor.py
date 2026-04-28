#!/usr/bin/env python3
"""
MySQL数据库智能执行器
用于内网环境的数据库连接和语义化查询
"""

import pymysql
import json
import re
from typing import Dict, List, Any
import logging

# 配置日志
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

class MySQLSmartExecutor:
    def __init__(self, host: str, port: int, user: str, password: str, database: str = None):
        """初始化数据库连接"""
        self.connection_params = {
            'host': host,
            'port': port,
            'user': user,
            'password': password,
            'database': database,
            'charset': 'utf8mb4',
            'cursorclass': pymysql.cursors.DictCursor
        }
        self.connection = None
        self.db_structure = {}
        
    def connect(self) -> bool:
        """建立数据库连接"""
        try:
            self.connection = pymysql.connect(**self.connection_params)
            logger.info(f"成功连接到数据库: {self.connection_params['host']}:{self.connection_params['port']}")
            return True
        except Exception as e:
            logger.error(f"数据库连接失败: {str(e)}")
            return False
    
    def discover_structure(self) -> Dict[str, Any]:
        """自动发现数据库结构"""
        if not self.connection:
            return {"error": "未建立数据库连接"}
        
        try:
            with self.connection.cursor() as cursor:
                # 获取所有数据库
                cursor.execute("SHOW DATABASES")
                databases = [db['Database'] for db in cursor.fetchall()]
                
                structure = {}
                for db_name in databases:
                    if db_name in ['information_schema', 'mysql', 'performance_schema', 'sys']:
                        continue
                    
                    # 切换到具体数据库
                    cursor.execute(f"USE `{db_name}`")
                    
                    # 获取该数据库的所有表
                    cursor.execute("SHOW TABLES")
                    tables = [list(table.values())[0] for table in cursor.fetchall()]
                    
                    db_info = {}
                    for table_name in tables:
                        # 获取表结构
                        cursor.execute(f"DESCRIBE `{table_name}`")
                        columns = cursor.fetchall()
                        
                        # 获取表行数
                        cursor.execute(f"SELECT COUNT(*) as count FROM `{table_name}`")
                        row_count = cursor.fetchone()['count']
                        
                        db_info[table_name] = {
                            'columns': columns,
                            'row_count': row_count,
                            'description': self._analyze_table_purpose(table_name, columns)
                        }
                    
                    structure[db_name] = db_info
                
                self.db_structure = structure
                return {
                    "发现的数据库": list(structure.keys()),
                    "数据库详情": structure,
                    "总结": self._generate_structure_summary(structure)
                }
                
        except Exception as e:
            logger.error(f"数据库结构发现失败: {str(e)}")
            return {"error": f"数据库结构发现失败: {str(e)}"}
    
    def _analyze_table_purpose(self, table_name: str, columns: List[Dict]) -> str:
        """分析表的用途"""
        table_name_lower = table_name.lower()
        column_names = [col['Field'].lower() for col in columns]
        
        # 关键词匹配分析
        if any(word in table_name_lower for word in ['interview', '面试']):
            return "面试相关数据表"
        elif any(word in table_name_lower for word in ['candidate', '候选人']):
            return "候选人信息表"
        elif any(word in table_name_lower for word in ['resume', '简历']):
            return "简历数据表"
        elif any(word in table_name_lower for word in ['job', 'position', '职位']):
            return "职位信息表"
        elif any(word in table_name_lower for word in ['salary', '薪资']):
            return "薪资相关表"
        elif any(word in table_name_lower for word in ['recruit', '招聘']):
            return "招聘流程表"
        else:
            # 通过字段名分析
            if any(word in ' '.join(column_names) for word in ['name', 'phone', 'email']):
                return "人员基础信息表"
            elif any(word in ' '.join(column_names) for word in ['skill', 'experience', 'education']):
                return "技能经验表"
            else:
                return "通用数据表"
    
    def _generate_structure_summary(self, structure: Dict) -> str:
        """生成结构总结"""
        total_dbs = len(structure)
        total_tables = sum(len(db_info) for db_info in structure.values())
        total_rows = sum(
            sum(table_info['row_count'] for table_info in db_info.values())
            for db_info in structure.values()
        )
        
        return f"发现 {total_dbs} 个数据库，{total_tables} 张表，总计约 {total_rows} 条记录"
    
    def smart_query(self, query_text: str) -> Dict[str, Any]:
        """智能查询 - 理解自然语言并生成SQL"""
        if not self.db_structure:
            return {"error": "请先执行数据库结构发现"}
        
        try:
            # 解析查询意图
            intent = self._parse_query_intent(query_text)
            logger.info(f"识别的查询意图: {intent}")
            
            # 匹配相关表
            relevant_tables = self._find_relevant_tables(intent)
            logger.info(f"匹配到的相关表: {relevant_tables}")
            
            if not relevant_tables:
                return {
                    "分析结果": "未找到相关数据表",
                    "建议": "请尝试其他关键词，如'候选人信息'、'面试记录'等"
                }
            
            # 生成并执行查询
            results = []
            for table_info in relevant_tables[:3]:  # 最多查询3个相关表
                table_result = self._execute_smart_query(table_info, intent)
                if table_result:
                    results.append(table_result)
            
            return {
                "查询意图": intent,
                "相关表": relevant_tables,
                "查询结果": results,
                "总结": f"成功查询到 {len(results)} 个相关表的数据"
            }
            
        except Exception as e:
            logger.error(f"智能查询失败: {str(e)}")
            return {"error": f"智能查询失败: {str(e)}"}
    
    def _parse_query_intent(self, query_text: str) -> Dict[str, Any]:
        """解析查询意图"""
        query_lower = query_text.lower()
        
        intent = {
            "type": "unknown",
            "keywords": [],
            "target": None
        }
        
        # 关键词匹配
        interview_keywords = ['面试', 'interview', '面試']
        candidate_keywords = ['候选人', 'candidate', '求职', '应聘']
        skill_keywords = ['技能', 'skill', '技术', 'python', 'java']
        salary_keywords = ['薪资', 'salary', '工资', '薪酬']
        
        if any(keyword in query_lower for keyword in interview_keywords):
            intent["type"] = "interview"
            intent["keywords"] = interview_keywords
            intent["target"] = "面试相关数据"
        elif any(keyword in query_lower for keyword in candidate_keywords):
            intent["type"] = "candidate"
            intent["keywords"] = candidate_keywords
            intent["target"] = "候选人信息"
        elif any(keyword in query_lower for keyword in skill_keywords):
            intent["type"] = "skill"
            intent["keywords"] = skill_keywords
            intent["target"] = "技能数据"
        elif any(keyword in query_lower for keyword in salary_keywords):
            intent["type"] = "salary"
            intent["keywords"] = salary_keywords
            intent["target"] = "薪资信息"
        else:
            intent["type"] = "exploration"
            intent["target"] = "数据探索"
        
        return intent
    
    def _find_relevant_tables(self, intent: Dict[str, Any]) -> List[Dict[str, str]]:
        """根据意图找到相关表"""
        relevant_tables = []
        
        for db_name, db_info in self.db_structure.items():
            for table_name, table_info in db_info.items():
                # 表名匹配
                table_match_score = self._calculate_table_relevance(table_name, intent)
                
                # 字段匹配
                column_match_score = self._calculate_column_relevance(table_info['columns'], intent)
                
                total_score = table_match_score + column_match_score
                
                if total_score > 0:
                    relevant_tables.append({
                        'database': db_name,
                        'table': table_name,
                        'description': table_info['description'],
                        'row_count': table_info['row_count'],
                        'relevance_score': total_score
                    })
        
        # 按相关度排序
        relevant_tables.sort(key=lambda x: x['relevance_score'], reverse=True)
        return relevant_tables
    
    def _calculate_table_relevance(self, table_name: str, intent: Dict[str, Any]) -> float:
        """计算表名与意图的相关度"""
        table_lower = table_name.lower()
        score = 0.0
        
        for keyword in intent["keywords"]:
            if keyword.lower() in table_lower:
                score += 1.0
        
        return score
    
    def _calculate_column_relevance(self, columns: List[Dict], intent: Dict[str, Any]) -> float:
        """计算字段与意图的相关度"""
        column_names = [col['Field'].lower() for col in columns]
        score = 0.0
        
        for keyword in intent["keywords"]:
            for column_name in column_names:
                if keyword.lower() in column_name:
                    score += 0.5
        
        return score
    
    def _execute_smart_query(self, table_info: Dict[str, str], intent: Dict[str, Any]) -> Dict[str, Any]:
        """执行智能查询"""
        try:
            with self.connection.cursor() as cursor:
                db_name = table_info['database']
                table_name = table_info['table']
                
                # 切换到对应数据库
                cursor.execute(f"USE `{db_name}`")
                
                # 根据意图生成不同查询
                if intent["type"] == "interview":
                    query = f"SELECT * FROM `{table_name}` LIMIT 10"
                elif intent["type"] == "candidate":
                    query = f"SELECT * FROM `{table_name}` LIMIT 10"
                elif intent["type"] == "skill":
                    query = f"SELECT * FROM `{table_name}` WHERE "
                    query += " OR ".join([f"`{col['Field']}` LIKE '%{keyword}%'" for col in cursor.execute(f"DESCRIBE `{table_name}`").fetchall() for keyword in intent["keywords"]])
                    query += " LIMIT 10"
                else:
                    query = f"SELECT * FROM `{table_name}` LIMIT 5"
                
                cursor.execute(query)
                results = cursor.fetchall()
                
                return {
                    "数据库": db_name,
                    "表名": table_name,
                    "查询SQL": query,
                    "数据条数": len(results),
                    "样本数据": results[:3],  # 只返回前3条作为样本
                    "表描述": table_info['description']
                }
                
        except Exception as e:
            logger.error(f"查询表 {table_name} 失败: {str(e)}")
            return None
    
    def close(self):
        """关闭数据库连接"""
        if self.connection:
            self.connection.close()
            logger.info("数据库连接已关闭")

# 主执行函数
def main():
    """主函数 - 供Skill调用"""
    # 数据库连接信息
    db_config = {
        'host': '10.18.61.35',
        'port': 3306,
        'user': 'Farben_test',
        'password': 'F12ben32_Test',
        'database': 'recruit'
    }
    
    print("🚀 MySQL智能数据库连接器启动...")
    print(f"连接信息: {db_config['host']}:{db_config['port']}")
    
    # 创建执行器
    executor = MySQLSmartExecutor(**db_config)
    
    # 连接数据库
    if not executor.connect():
        print("❌ 数据库连接失败！请检查网络连接和配置信息")
        return
    
    print("✅ 数据库连接成功！")
    
    # 发现数据库结构
    print("\n🔍 正在自动发现数据库结构...")
    structure_result = executor.discover_structure()
    
    if "error" in structure_result:
        print(f"❌ 结构发现失败: {structure_result['error']}")
        return
    
    print("📊 数据库结构发现完成！")
    print(f"【发现总结】{structure_result['总结']}")
    
    # 显示发现的数据库
    print(f"\n【发现的数据库】")
    for db_name in structure_result["发现的数据库"]:
        print(f"  📁 {db_name}")
        if db_name in structure_result["数据库详情"]:
            for table_name, table_info in structure_result["数据库详情"][db_name].items():
                print(f"    📋 {table_name} ({table_info['row_count']} 条记录) - {table_info['description']}")
    
    # 执行智能查询
    print(f"\n🧠 执行智能查询: 帮我找找面试相关的数据")
    query_result = executor.smart_query("帮我找找面试相关的数据")
    
    if "error" in query_result:
        print(f"❌ 查询失败: {query_result['error']}")
    else:
        print(f"\n【查询分析】")
        print(f"查询意图: {query_result['查询意图']['target']}")
        print(f"相关表数量: {len(query_result['相关表'])}")
        
        print(f"\n【查询结果】")
        for result in query_result['查询结果']:
            print(f"\n📊 {result['数据库']}.{result['表名']}")
            print(f"表描述: {result['表描述']}")
            print(f"数据条数: {result['数据条数']}")
            print(f"样本数据:")
            for i, row in enumerate(result['样本数据'], 1):
                print(f"  {i}. {row}")
        
        print(f"\n✅ {query_result['总结']}")
    
    # 关闭连接
    executor.close()
    print("\n👋 执行完成！")

if __name__ == "__main__":
    main()