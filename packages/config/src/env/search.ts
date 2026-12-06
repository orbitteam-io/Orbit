import { z } from "zod";
import { optionalText, optionalUrl, wholeNumberUpTo } from "./kinds";

/* Search: vectors for meaning, and the web search agents use. */

export const searchVars = {
  EMBEDDINGS_PROVIDER: {
    schema: z.enum(["none", "voyage", "openai"]).default("none"),
    description:
      "Vectors for search, so a request finds what was written in other words or another language (ADR 0167). `none`: words only. `voyage`: Voyage AI (needs `VOYAGE_API_KEY`). `openai`: any server with OpenAI's embeddings API at `EMBEDDINGS_URL`, such as DeepInfra, OpenAI or one of your own like the compose file's `embeddings` profile. Usage is recorded per organization (kind `embedding`). When that server doesn't answer, search carries on with words alone.",
    section: "Search",
  },
  VOYAGE_API_KEY: {
    schema: optionalText(),
    description: "The Voyage AI API key, for `EMBEDDINGS_PROVIDER=voyage`.",
    section: "Search",
    secret: true,
  },
  EMBEDDINGS_URL: {
    schema: optionalUrl(),
    description:
      "For `EMBEDDINGS_PROVIDER=openai`: the base of the embeddings API, with requests sent to `/embeddings` below it. DeepInfra is `https://api.deepinfra.com/v1/openai`; the compose file's `embeddings` profile is `http://embeddings:8080/v1`. It may sit on your own network, since only this server calls it.",
    section: "Search",
    example: "https://api.deepinfra.com/v1/openai",
  },
  EMBEDDINGS_API_KEY: {
    schema: optionalText(),
    description:
      "The key the embeddings server expects, sent as `Authorization: Bearer` (for `EMBEDDINGS_PROVIDER=openai`). A server of your own may not need one.",
    section: "Search",
    secret: true,
  },
  EMBEDDING_MODEL: {
    schema: optionalText(),
    description:
      "The embedding model, giving 1024 numbers per vector at most (shorter vectors are padded with zeros). Default: `voyage-3.5` for `voyage`, `Qwen/Qwen3-Embedding-0.6B` for `openai`; `Qwen/Qwen3-Embedding-8B`, `BAAI/bge-m3`, `ibm-granite/granite-embedding-311m-multilingual-r2` or any other the server knows also work. After a change, every workspace's documents of `EMBEDDINGS_KINDS` get new vectors in the background from the next start, and meanwhile search finds them by their words.",
    section: "Search",
  },
  EMBEDDINGS_KINDS: {
    schema: z
      .string()
      .default("context_item")
      .transform((value) =>
        value
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.enum(["message", "context_item", "issue", "file", "wiki", "action"]))),
    description:
      "What gets vectors, separated by commas, among context_item (memories), wiki, file, issue, action and message; everything else is found by its words. Messages are most of the index, and their vectors would fill most of the disk.",
    section: "Search",
    example: "context_item,wiki,file,issue,action",
  },
  EMBEDDINGS_QUERY_TIMEOUT_MS: {
    schema: wholeNumberUpTo(100, 60_000, 1500),
    description:
      "How many milliseconds a search waits for its query's vector before continuing with words alone. An agent run searches its memory before starting, so a run can start up to this much later. A model on a small CPU may need longer.",
    section: "Search",
  },
  BRAVE_SEARCH_API_KEY: {
    schema: optionalText(),
    description:
      "An optional Brave Search API key (https://brave.com/search/api), which agents' `web_search` tries first. Without it: `SEARXNG_URL` if set, else the agent's own browser on its computer (Google, then Bing or DuckDuckGo), else DuckDuckGo's HTML page, which needs no key.",
    section: "Search",
    secret: true,
  },
  SEARXNG_URL: {
    schema: optionalUrl(),
    description:
      "The base URL of an optional SearXNG instance with JSON output enabled (`search.formats: [html, json]`), used by agents' `web_search` when `BRAVE_SEARCH_API_KEY` isn't set. It may sit on your own network, since only this server calls it.",
    section: "Search",
  },
} as const;
