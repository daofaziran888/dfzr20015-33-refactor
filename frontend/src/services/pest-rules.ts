/**
 * 病情等级 → 植保建议规则入口（等价于 `./assessment-basis`）。
 * 唯一规则真相源在 `./assessment-basis`；`@/domain/pest-assessment`
 * 与 `@/domain/pest` 也转出同一套依据 API。
 */
export * from './assessment-basis'
