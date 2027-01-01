import '../terms.css'
import { journeyLabel } from '../journeys'
import type { TimeBlock } from '../types'

export function JourneyBadge({ block }: { block: TimeBlock }) {
  if (!block.journey) return null
  return <small className="journey-badge" data-journey-id={block.journey.id} data-journey-part={block.journey.part}>{journeyLabel(block)}</small>
}
