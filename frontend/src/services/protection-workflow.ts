/**
 * 植保领用执行工作流的统一导入入口（等价于 `./protection-service`）。
 * 领域纯规则与类型从 `@/domain/protection` 转出，便于测试与界面按需引用。
 */
export * from './protection-service'
export {
  createWorkflowState,
  buildRequisition,
  confirmTaskExecution,
  registerTaskReceipt,
  resumeTaskCredential,
  openWithdrawalCase,
  settleWithdrawalCase,
  findOpenCase,
  selectDoableTasks,
  selectExecutionRegistry,
  getExecutionStatus,
  selectTasksForPest,
} from '@/domain/protection'
export type {
  ProtectionWorkflowState,
  ProtectionRequisition,
  ProtectionTask,
  ProtectionTaskStatus,
  ExecutionCredential,
  ReceiptState,
  ReceiptSource,
  WithdrawalCase,
  WithdrawalCaseStatus,
  WithdrawalSettlement,
  WithdrawalOutcome,
  WithdrawalConflictSnapshot,
  ProtectionEvent,
  RequisitionInput,
  ExecutionConfirmInput,
  ReceiptInput,
  WithdrawalInput,
  DomainResult,
} from '@/domain/protection'
