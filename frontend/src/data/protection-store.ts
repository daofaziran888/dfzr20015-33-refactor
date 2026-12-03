/**
 * 植保领用执行工作流的本机持久化。
 *
 * 与 `local-store.ts` 同样使用 localStorage（刷新/重开浏览器、手机休眠重开都还在），
 * 但使用独立键，避免与 18 个业务模块的 entries 混在一起。
 * `reopenProtectionState()` 丢弃内存缓存并从 localStorage 重读，
 * 用于在测试或排障时模拟「手机休眠 → 重开」后恢复现场。
 */
import { createWorkflowState } from '@/domain/protection'
import type { ProtectionWorkflowState } from '@/domain/protection'

export const PROTECTION_STORAGE_KEY = 'field-patrol:protection-workflow'
export const DEVICE_ID_STORAGE_KEY = 'field-patrol:device-id'

function cloneState<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function readStorage(): ProtectionWorkflowState {
  const empty = createWorkflowState()
  if (!hasStorage()) return empty
  const raw = window.localStorage.getItem(PROTECTION_STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(PROTECTION_STORAGE_KEY, JSON.stringify(empty))
    return empty
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ProtectionWorkflowState>
    // 与空状态合并，保证旧版本/缺字段数据也能读出。
    return {
      ...empty,
      ...parsed,
      version: 1,
      seq: Number(parsed.seq) || 0,
      requisitions: Array.isArray(parsed.requisitions) ? parsed.requisitions : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    }
  } catch {
    window.localStorage.setItem(PROTECTION_STORAGE_KEY, JSON.stringify(empty))
    return empty
  }
}

let cache: ProtectionWorkflowState | null = null

/** 读取当前工作流状态（首次访问从 localStorage 播种） */
export function loadProtectionState(): ProtectionWorkflowState {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

/** 持久化工作流状态并更新内存缓存 */
export function saveProtectionState(state: ProtectionWorkflowState): void {
  const next = cloneState(state)
  cache = next
  if (hasStorage()) {
    window.localStorage.setItem(PROTECTION_STORAGE_KEY, JSON.stringify(next))
  }
}

/** 清空工作流（测试与「回到初始」用） */
export function resetProtectionState(): ProtectionWorkflowState {
  const empty = createWorkflowState()
  cache = empty
  if (hasStorage()) {
    window.localStorage.removeItem(PROTECTION_STORAGE_KEY)
  }
  return empty
}

/**
 * 模拟手机休眠后重开：丢弃进程内缓存，强制从 localStorage 重新读取。
 * 已正式登记的执行凭据、回执状态、领用与交割记录都应原样恢复。
 */
export function reopenProtectionState(): ProtectionWorkflowState {
  cache = null
  return loadProtectionState()
}

export function protectionStorageKey(): string {
  return PROTECTION_STORAGE_KEY
}

/** 取得（并持久化）这台手机的设备标识，同一手机的领用/执行/撤回共用 */
export function getDeviceId(): string {
  if (hasStorage()) {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)
    if (existing) return existing
    const generated = `phone-${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated)
    return generated
  }
  return 'phone-local'
}
