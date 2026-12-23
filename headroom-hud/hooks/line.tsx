import type { ClientElements } from 'claude-code'

import type { Seg } from './lib'

/** One row of segments. The hooks module and the surface module draw with the same code. */
export const line = ({ Text }: Pick<ClientElements, 'Text'>, segs: readonly Seg[], key?: string) => (
  <Text key={key} wrap="truncate-end">
    {segs.map((g, i) => (
      <Text key={`${i}`} color={g.color} backgroundColor={g.bg} weight={g.bg ? 'bold' : undefined} dimColor={g.dim}>
        {g.text}
      </Text>
    ))}
  </Text>
)
