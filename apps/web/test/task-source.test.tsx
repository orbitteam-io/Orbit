import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, settle } from "./render";

afterEach(cleanup);
for (const thread of [false, true]) {
  test(`task source jumps to the exact ${thread ? "thread reply" : "channel message"}`, async () => {
    const api = createFakeApi(seedState());
    const get = api.issues.get.bind(api.issues);
    api.issues.get = async (org, number) => ({
      ...(await get(org, number)),
      source: { type: "message", channelId: ENG_ID, messageId: "m-1", ...(thread ? { threadId: "root-1" } : {}) },
    });
    await renderApp(`/org/${ORG_ID}/issues/128`, { api });
    await settle(12);
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`/org/${ORG_ID}/${thread ? "threads/root-1" : "c/" + ENG_ID}?m=m-1`);
  });
}
