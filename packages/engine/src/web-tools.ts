/**
 * The public web for agents, in `web/*`: names and types (`names.ts`), walls (`blocked.ts`), DuckDuckGo's page
 * (`duckduckgo.ts`), image services' answers (`image-results.ts`), requests (`http.ts`), and the tools `web_search`
 * (`search.ts`), `web_fetch` (`fetch-page.ts`), `image_search` (`image-search.ts`) and `show_image`
 * (`show-image.ts`), gathered by `source.ts`.
 */
export { blockedPage } from "./web/blocked";
export { parseDuckDuckGoHtml } from "./web/duckduckgo";
export { parseBraveImages, parseCommonsImages, parseSearxngImages } from "./web/image-results";
export {
  type BrowserPageReader,
  IMAGE_SEARCH_TOOL,
  type ImageSearchResult,
  type SearchResult,
  SHOW_IMAGE_LIMITS,
  SHOW_IMAGE_TOOL,
  WEB_FETCH_TOOL,
  WEB_SEARCH_TOOL,
  WEB_USAGE_PROVIDER,
  type WebToolDeps,
} from "./web/names";
export { createWebToolSource } from "./web/source";
