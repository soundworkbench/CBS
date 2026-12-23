# 示例验收测试清单（UAT Matrix）

<!-- 由 scripts/qa/render-uat-matrix.mjs 从 matrix.json 生成。 -->

共 72 条用例，覆盖六个业务域、六个标准角色和匿名访问。

使用隔离环境和单角色账号执行验收。匿名用例使用新的浏览器会话。执行写操作后，重新读取记录确认结果，再清理夹具。
自动化链接指向覆盖相关行为的回归测试。其余步骤按用例手工核验。

修改 `matrix.json` 后运行 `node quality/matrix.mjs` 生成本页。使用 --check 核验同步。

## 洞察

### UAT-INS-001 洞察 · rd_builder · 读取

**入口** 洞察 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-002 洞察 · rd_pmo · 读取

**入口** 洞察 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-003 洞察 · plm_admin · 读取

**入口** 洞察 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-004 洞察 · doc_control · 读取

**入口** 洞察 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-005 洞察 · rd_member · 读取

**入口** 洞察 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-006 洞察 · rd_viewer · 读取

**入口** 洞察 · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-007 洞察 · anonymous · 读取

**入口** 洞察 · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-008 洞察 · rd_builder · 编辑

**入口** 洞察 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-009 洞察 · rd_pmo · 编辑

**入口** 洞察 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-010 洞察 · plm_admin · 编辑

**入口** 洞察 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-011 洞察 · doc_control · 编辑

**入口** 洞察 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-INS-012 洞察 · rd_member · 编辑

**入口** 洞察 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

## 规划

### UAT-PLN-001 规划 · rd_builder · 读取

**入口** 规划 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-002 规划 · rd_pmo · 读取

**入口** 规划 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-003 规划 · plm_admin · 读取

**入口** 规划 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-004 规划 · doc_control · 读取

**入口** 规划 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-005 规划 · rd_member · 读取

**入口** 规划 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-006 规划 · rd_viewer · 读取

**入口** 规划 · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-007 规划 · anonymous · 读取

**入口** 规划 · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-008 规划 · rd_builder · 编辑

**入口** 规划 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-009 规划 · rd_pmo · 编辑

**入口** 规划 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-010 规划 · plm_admin · 编辑

**入口** 规划 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-011 规划 · doc_control · 编辑

**入口** 规划 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLN-012 规划 · rd_member · 编辑

**入口** 规划 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

## IPD

### UAT-IPD-001 IPD · rd_builder · 读取

**入口** IPD · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-002 IPD · rd_pmo · 读取

**入口** IPD · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-003 IPD · plm_admin · 读取

**入口** IPD · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-004 IPD · doc_control · 读取

**入口** IPD · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-005 IPD · rd_member · 读取

**入口** IPD · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-006 IPD · rd_viewer · 读取

**入口** IPD · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-007 IPD · anonymous · 读取

**入口** IPD · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-008 IPD · rd_builder · 编辑

**入口** IPD · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-009 IPD · rd_pmo · 编辑

**入口** IPD · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-010 IPD · plm_admin · 编辑

**入口** IPD · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-011 IPD · doc_control · 编辑

**入口** IPD · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-IPD-012 IPD · rd_member · 编辑

**入口** IPD · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

## GTM

### UAT-GTM-001 GTM · rd_builder · 读取

**入口** GTM · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-002 GTM · rd_pmo · 读取

**入口** GTM · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-003 GTM · plm_admin · 读取

**入口** GTM · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-004 GTM · doc_control · 读取

**入口** GTM · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-005 GTM · rd_member · 读取

**入口** GTM · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-006 GTM · rd_viewer · 读取

**入口** GTM · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-007 GTM · anonymous · 读取

**入口** GTM · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-008 GTM · rd_builder · 编辑

**入口** GTM · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-009 GTM · rd_pmo · 编辑

**入口** GTM · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-010 GTM · plm_admin · 编辑

**入口** GTM · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-011 GTM · doc_control · 编辑

**入口** GTM · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GTM-012 GTM · rd_member · 编辑

**入口** GTM · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

## PLM

### UAT-PLM-001 PLM · rd_builder · 读取

**入口** PLM · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-002 PLM · rd_pmo · 读取

**入口** PLM · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-003 PLM · plm_admin · 读取

**入口** PLM · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-004 PLM · doc_control · 读取

**入口** PLM · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-005 PLM · rd_member · 读取

**入口** PLM · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-006 PLM · rd_viewer · 读取

**入口** PLM · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-007 PLM · anonymous · 读取

**入口** PLM · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-008 PLM · rd_builder · 编辑

**入口** PLM · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-009 PLM · rd_pmo · 编辑

**入口** PLM · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-010 PLM · plm_admin · 编辑

**入口** PLM · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-011 PLM · doc_control · 编辑

**入口** PLM · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-PLM-012 PLM · rd_member · 编辑

**入口** PLM · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

## 治理与跨插件集成

### UAT-GOV-001 治理与跨插件集成 · rd_builder · 读取

**入口** 治理与跨插件集成 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-002 治理与跨插件集成 · rd_pmo · 读取

**入口** 治理与跨插件集成 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-003 治理与跨插件集成 · plm_admin · 读取

**入口** 治理与跨插件集成 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-004 治理与跨插件集成 · doc_control · 读取

**入口** 治理与跨插件集成 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-005 治理与跨插件集成 · rd_member · 读取

**入口** 治理与跨插件集成 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-006 治理与跨插件集成 · rd_viewer · 读取

**入口** 治理与跨插件集成 · **角色** `rd_viewer` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-007 治理与跨插件集成 · anonymous · 读取

**入口** 治理与跨插件集成 · **角色** `anonymous` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 读取示例记录

- **预期** 拒绝匿名访问
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-008 治理与跨插件集成 · rd_builder · 编辑

**入口** 治理与跨插件集成 · **角色** `rd_builder` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-009 治理与跨插件集成 · rd_pmo · 编辑

**入口** 治理与跨插件集成 · **角色** `rd_pmo` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-010 治理与跨插件集成 · plm_admin · 编辑

**入口** 治理与跨插件集成 · **角色** `plm_admin` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-011 治理与跨插件集成 · doc_control · 编辑

**入口** 治理与跨插件集成 · **角色** `doc_control` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)

### UAT-GOV-012 治理与跨插件集成 · rd_member · 编辑

**入口** 治理与跨插件集成 · **角色** `rd_member` · **优先级** P1

- **前置条件** 创建隔离的示例记录

1. 编辑示例记录

- **预期** 访问结果符合配置的角色范围
- **红线** 禁止越权修改
- **自动化** [vitest](../tests/server-access-control.test.ts)
