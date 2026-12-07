import type { ToolSource } from "../tools/types";
import { webFetchTool } from "./fetch-page";
import { imageSearchTool } from "./image-search";
import type { WebToolDeps } from "./names";
import { webSearchTool } from "./search";
import { showImageTool, shownPictures } from "./show-image";

/** The web's tools: search, fetch, image search, and `show_image` where pictures can be saved. */
export function createWebToolSource(deps: WebToolDeps = {}): ToolSource {
  const http = deps.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const search = webSearchTool(deps, http);
  const fetchPage = webFetchTool(deps);
  const imageSearch = imageSearchTool(deps, http);
  const shown = shownPictures();
  return {
    name: "web",
    tools: async () => [
      search,
      fetchPage,
      imageSearch,
      ...(deps.artifacts ? [showImageTool(deps, deps.artifacts, shown)] : []),
    ],
  };
}
