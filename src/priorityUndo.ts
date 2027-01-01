import type { PlannerData } from './types'

/** Full snapshots used by the Undo toast. */
export class PriorityUndo {
  private previous: PlannerData | null = null

  save(data: PlannerData): void {
    this.previous = data
  }

  take(): PlannerData | null {
    const previous = this.previous
    this.previous = null
    return previous
  }

  clear(): void {
    this.previous = null
  }
}
