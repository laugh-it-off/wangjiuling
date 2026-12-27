import fs from 'node:fs'

/**
 * 知识库检索评分参数。
 * 默认值保持当前行为；data/knowledge/search-scoring.json 可覆盖。
 */
export interface SearchScoringConfig {
  version: number
  candidateLimit: number
  vectorCandidateLimit: number
  ftsScoreWeight: number
  bm25FieldWeights: {
    title: number
    aliases: number
    entity: number
    heading: number
    text: number
  }
  likeFieldWeights: {
    title: number
    aliases: number
    entity: number
    heading: number
    text: number
  }
  queryCoverageWeight: number
  exactTitleMatchBonus: number
  folderBoost: number
  vectorWeight: number
  vectorMinSimilarity: number
  strongEvidenceScore: number
}

export const SEARCH_SCORING_FILE_NAME = 'search-scoring.json'

export const DEFAULT_SEARCH_SCORING: SearchScoringConfig = {
  version: 1,
  candidateLimit: 800,
  vectorCandidateLimit: 2000,
  ftsScoreWeight: 2,
  bm25FieldWeights: {
    title: 8,
    aliases: 6,
    entity: 4,
    heading: 3,
    text: 1
  },
  likeFieldWeights: {
    title: 6,
    aliases: 4,
    entity: 3,
    heading: 2,
    text: 1
  },
  queryCoverageWeight: 3,
  exactTitleMatchBonus: 3,
  folderBoost: 6,
  vectorWeight: 10,
  vectorMinSimilarity: 0.25,
  strongEvidenceScore: 8
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function weightOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function integerAtLeast(value: unknown, fallback: number, min: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min ? value : fallback
}

export function normalizeSearchScoring(input: unknown): SearchScoringConfig {
  const source = recordOf(input)
  const bm25 = recordOf(source.bm25FieldWeights)
  const like = recordOf(source.likeFieldWeights)
  const defaults = DEFAULT_SEARCH_SCORING
  return {
    version: defaults.version,
    candidateLimit: integerAtLeast(source.candidateLimit, defaults.candidateLimit, 1),
    vectorCandidateLimit: integerAtLeast(
      source.vectorCandidateLimit,
      defaults.vectorCandidateLimit,
      1
    ),
    ftsScoreWeight: weightOf(source.ftsScoreWeight, defaults.ftsScoreWeight),
    bm25FieldWeights: {
      title: weightOf(bm25.title, defaults.bm25FieldWeights.title),
      aliases: weightOf(bm25.aliases, defaults.bm25FieldWeights.aliases),
      entity: weightOf(bm25.entity, defaults.bm25FieldWeights.entity),
      heading: weightOf(bm25.heading, defaults.bm25FieldWeights.heading),
      text: weightOf(bm25.text, defaults.bm25FieldWeights.text)
    },
    likeFieldWeights: {
      title: weightOf(like.title, defaults.likeFieldWeights.title),
      aliases: weightOf(like.aliases, defaults.likeFieldWeights.aliases),
      entity: weightOf(like.entity, defaults.likeFieldWeights.entity),
      heading: weightOf(like.heading, defaults.likeFieldWeights.heading),
      text: weightOf(like.text, defaults.likeFieldWeights.text)
    },
    queryCoverageWeight: weightOf(source.queryCoverageWeight, defaults.queryCoverageWeight),
    exactTitleMatchBonus: weightOf(source.exactTitleMatchBonus, defaults.exactTitleMatchBonus),
    folderBoost: weightOf(source.folderBoost, defaults.folderBoost),
    vectorWeight: weightOf(source.vectorWeight, defaults.vectorWeight),
    vectorMinSimilarity: (() => {
      const value = source.vectorMinSimilarity
      return typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1
        ? value
        : defaults.vectorMinSimilarity
    })(),
    strongEvidenceScore: weightOf(source.strongEvidenceScore, defaults.strongEvidenceScore)
  }
}

export function loadSearchScoringConfig(
  file: string,
  log?: (message: string) => void
): SearchScoringConfig {
  try {
    if (!fs.existsSync(file)) return normalizeSearchScoring({})
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const scoring = normalizeSearchScoring(parsed)
    log?.(`kb search scoring loaded: ${file}`)
    return scoring
  } catch (e) {
    log?.(
      `kb search scoring invalid, using defaults: ${e instanceof Error ? e.message : String(e)}`
    )
    return normalizeSearchScoring({})
  }
}
