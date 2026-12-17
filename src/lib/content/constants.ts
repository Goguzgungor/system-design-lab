export const COMPONENT_CATEGORIES = [
  "edge",
  "compute",
  "cache",
  "database",
  "storage",
  "messaging",
  "observability",
  "external",
] as const;
export type ComponentCategory = (typeof COMPONENT_CATEGORIES)[number];

/** Fixed component ids and their categories. Keep in sync with content/README.md. */
export const COMPONENT_CATEGORY_BY_ID = {
  client: "edge",
  dns: "edge",
  cdn: "edge",
  "load-balancer": "edge",
  "api-gateway": "edge",
  "rate-limiter": "edge",
  "app-server": "compute",
  service: "compute",
  worker: "compute",
  scheduler: "compute",
  "serverless-function": "compute",
  "websocket-server": "compute",
  "auth-service": "compute",
  "notification-service": "compute",
  "id-generator": "compute",
  "ml-model": "compute",
  "workflow-engine": "compute",
  coordination: "compute",
  cache: "cache",
  "sql-db": "database",
  "read-replica": "database",
  "sharded-db": "database",
  "kv-store": "database",
  "document-db": "database",
  "wide-column-db": "database",
  "graph-db": "database",
  "time-series-db": "database",
  "search-index": "database",
  "geo-index": "database",
  "vector-db": "database",
  "object-storage": "storage",
  "data-warehouse": "storage",
  "message-queue": "messaging",
  "event-stream": "messaging",
  "stream-processor": "messaging",
  "batch-processor": "messaging",
  cdc: "messaging",
  monitoring: "observability",
  logging: "observability",
  "third-party-api": "external",
} as const satisfies Record<string, ComponentCategory>;

export type ComponentId = keyof typeof COMPONENT_CATEGORY_BY_ID;
export const COMPONENT_IDS = Object.keys(COMPONENT_CATEGORY_BY_ID) as [
  ComponentId,
  ...ComponentId[],
];

export const QUESTION_CATEGORIES = [
  "fundamentals",
  "social",
  "messaging",
  "location",
  "media",
  "commerce",
  "data",
  "infrastructure",
  "productivity",
  "ai",
] as const;
export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** Required `##` sections of a question file, in order. */
export const QUESTION_SECTIONS = [
  "Problem",
  "Clarifying Questions",
  "Functional Requirements",
  "Non-Functional Requirements",
  "Capacity Estimation",
  "API Design",
  "Data Model",
  "High-Level Design",
  "Deep Dives",
  "Key Points",
  "Trade-offs and Alternatives",
  "Common Mistakes",
  "Follow-up Questions",
] as const;
export type QuestionSection = (typeof QUESTION_SECTIONS)[number];

/** Required `##` sections of a component file, in order (after the intro paragraph). */
export const COMPONENT_SECTIONS = ["When to use", "Trade-offs", "Interview tips"] as const;

export const WORD_RANGES: Record<Difficulty, [number, number]> = {
  easy: [1500, 2500],
  medium: [2500, 4000],
  hard: [3500, 5500],
};
