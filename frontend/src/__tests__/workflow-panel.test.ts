/**
 * 界面级验收：用 @vue/test-utils 在 happy-dom 中挂载真实面板，
 * 按叙事顺序点击「发起领用 → 执行确认 → 休眠重开 → 评估页撤回 → 植保页交割」。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

import ProtectionPanel from '@/components/ProtectionPanel.vue'
import PestAssessmentPanel from '@/components/PestAssessmentPanel.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { resetModule } from '@/api/local-service'
import { resetProtectionWorkflow } from '@/services/protection-service'
import { listRows, saveRows } from '@/data/local-store'

beforeEach(() => {
  resetModule('pest')
  resetProtectionWorkflow()
  localStorage.removeItem('field-patrol:device-id')
})

describe('ProtectionPanel 单页交互', () => {
  it('发起领用、执行确认、模拟重开、补登历史回执、核对依据', async () => {
    const wrapper = mount(ProtectionPanel)
    await flushPromises()

    const requisitionBtn = wrapper.find('[data-testid="requisition-2"]')
    expect(requisitionBtn.exists()).toBe(true)
    expect(requisitionBtn.attributes('disabled')).toBeUndefined()

    await requisitionBtn.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="doable-task-"]')).toHaveLength(3)
    expect(wrapper.find('[data-testid="requisition-card-LY-0001"]').exists()).toBe(true)

    // 第一项（高效化学药剂 PT-0001）现场执行确认
    await wrapper.find('[data-testid="confirm-PT-0001"]').trigger('click')
    await flushPromises()
    const registryRow = wrapper.find('[data-testid="execution-row-PT-0001"]')
    expect(registryRow.exists()).toBe(true)
    expect(registryRow.text()).toContain('EX-0001')
    expect(wrapper.text()).toContain('回执待回传')
    expect(wrapper.find('[data-testid="resume-PT-0001"]').exists()).toBe(true)

    // 休眠重开：面板从 localStorage 恢复，凭据仍在
    await wrapper.find('[data-testid="simulate-reopen"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="execution-row-PT-0001"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="confirm-PT-0001"]').exists()).toBe(false) // 已不在可办清单

    // 重开后补登历史回执
    await wrapper.find('[data-testid="historical-receipt-PT-0001"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="execution-row-PT-0001"]').text()).toContain('回执已登记')
    expect(wrapper.find('[data-testid="historical-receipt-PT-0001"]').exists()).toBe(false)

    // 核对领用单依据
    await wrapper.find('[data-testid="verify-requisition-LY-0001"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="requisition-check-LY-0001"]').text()).toContain('原样复算')

    wrapper.unmount()
  })

  it('无有效程度的历史评估在领用源中被禁用并说明原因', async () => {
    const rows = listRows('pest')
    saveRows('pest', [
      ...rows,
      {
        id: 9901,
        status: '已确认',
        pending: false,
        abnormal: false,
        '发现日期': '2026-01-02',
        '病虫种类': '稻飞虱',
        '发生程度': '',
        '危害部位': '',
        '登记编号': 'PEST-LEGACY-01',
        '负责人': '张三',
        '生效版本': 'v0.9',
        '备注说明': '纸质补录',
      },
    ])

    const wrapper = mount(ProtectionPanel)
    await flushPromises()
    const legacyButton = wrapper.find('[data-testid="requisition-9901"]')
    expect(legacyButton.exists()).toBe(true)
    expect(legacyButton.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="requisition-source-9901"]').text()).toContain('无有效程度')
    wrapper.unmount()
  })
})

describe('评估页与植保页跨页冲突处理', () => {
  it('评估页撤回 → 植保页可核对执行登记并办理交割，未执行任务退出', async () => {
    // 手机上先在植保页领用重度稻飞虱并确认第一项执行
    const protection = mount(ProtectionPanel)
    await flushPromises()
    await protection.find('[data-testid="requisition-2"]').trigger('click')
    await flushPromises()
    await protection.find('[data-testid="confirm-PT-0001"]').trigger('click')
    await flushPromises()
    protection.unmount()

    // 回到病虫害评估页面，点该记录行的「撤回记录」
    const pestView = mount(WorkbenchView, { props: { moduleKey: 'pest' } })
    await flushPromises()
    const row = pestView.find('[data-testid="row-2"]')
    expect(row.attributes('data-status')).toBe('已确认')
    await pestView.find('[data-testid="action-2-撤回记录"]').trigger('click')
    await flushPromises()
    expect(pestView.find('[data-testid="row-2"]').attributes('data-status')).toBe('已撤回')

    // 评估页依据面板出现待交割案件，可直接办理交割
    expect(pestView.find('[data-testid="pest-case-WD-0001"]').exists()).toBe(true)
    await pestView.find('[data-testid="pest-settle-WD-0001"]').trigger('click')
    await flushPromises()
    expect(pestView.find('[data-testid="pest-case-WD-0001"]').attributes('data-status')).toBe('已交割')
    pestView.unmount()

    // 回到植保页：执行登记仍在；可办清单已空；交割结果含 1 保留 + 2 退出
    const treatmentView = mount(WorkbenchView, { props: { moduleKey: 'treatment' } })
    await flushPromises()
    expect(treatmentView.find('[data-testid="execution-row-PT-0001"]').exists()).toBe(true)
    expect(treatmentView.find('[data-testid="doable-empty"]').exists()).toBe(true)
    expect(treatmentView.find('[data-testid="case-card-WD-0001"]').attributes('data-status')).toBe('已交割')
    const outcomes = treatmentView.findAll('[data-testid^="outcome-"]')
    expect(outcomes).toHaveLength(3)
    const retained = treatmentView.find('[data-testid="outcome-PT-0001"]').text()
    expect(retained).toContain('执行保留')
    expect(retained).toContain('EX-0001')
    expect(treatmentView.find('[data-testid="outcome-PT-0002"]').text()).toContain('未执行退出')
    expect(treatmentView.find('[data-testid="outcome-PT-0003"]').text()).toContain('未执行退出')
    treatmentView.unmount()
  })

  it('PestAssessmentPanel 原样展示无有效程度历史行并给出核对结果', async () => {
    const rows = listRows('pest')
    saveRows('pest', [
      ...rows,
      {
        id: 9902,
        status: '已确认',
        pending: false,
        abnormal: false,
        '发现日期': '2026-02-02',
        '病虫种类': '稻飞虱',
        '发生程度': '严重',
        '危害部位': '',
        '登记编号': 'PEST-LEGACY-02',
        '负责人': '李四',
        '生效版本': 'v0.8',
        '备注说明': '旧口径等级',
      },
    ])
    const wrapper = mount(PestAssessmentPanel)
    await flushPromises()
    const legacyRow = wrapper.find('[data-testid="basis-row-9902"]')
    expect(legacyRow.attributes('data-valid')).toBe('false')
    expect(legacyRow.text()).toContain('无有效程度')
    await wrapper.find('[data-testid="verify-basis-9902"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="basis-check-9902"]').text()).toContain('复算一致')
    wrapper.unmount()
  })
})
