/** Test doubles (`@cyryx-orbit/providers/testing`): a scripted model provider, its pictures, and fake embeddings. */
export { createFakeEmbeddings } from "./embeddings";
export { fakeImagePng } from "./fake/picture";
export {
  createFakeProvider,
  type FakeCall,
  type FakeImageCall,
  type FakeImageReply,
  type FakeProvider,
  type FakeReply,
} from "./fake/provider";
