import type { ClientModule } from 'claude-code'

import { type Seg, animate } from './lib'
import { line } from './line'

// a sweep crosses a wide gauge at some 50 ms a cell; the glyph and the breath need less
const COMET_FRAME_MS = 50
const FRAME_MS = 120

/** One line in motion. Its frames are drawn here, so none of them asks the hooks module. */
const Motion: ClientModule<Seg[], number> = (segs, surface) => {
  if (surface.state === undefined) {
    const step = segs.some(g => g.move === 'comet') ? COMET_FRAME_MS : FRAME_MS
    let ms = 0
    surface.setState(ms)
    surface.every(step, () => {
      ms += step
      if (!surface.isMotionReduced) surface.setState(ms)
    })
  }
  return line(surface.elements, surface.isMotionReduced ? segs : animate(segs, surface.state ?? 0))
}

export default Motion
