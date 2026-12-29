import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isLocalRequest } from "@/lib/server/localOnly";
import { hashInput, parseCreateRequest } from "@/lib/server/validation";

const valid = { requestId: randomUUID(), mode: "demo", model: "demo-print", prompt: "  a tile  ", aspectRatio: "1:1" };

describe("create requests", () => {
  it("accepts a valid request and trims the prompt", () => {
    expect(parseCreateRequest(valid)).toEqual({
      id: valid.requestId,
      modelName: null,
      input: { mode: "demo", model: "demo-print", prompt: "a tile", aspectRatio: "1:1" },
    });
  });

  it.each([
    ["no body", null],
    ["a blank prompt", { ...valid, prompt: " \n\t " }],
    ["a missing prompt", { ...valid, prompt: undefined }],
    ["a prompt that is too long", { ...valid, prompt: "x".repeat(2001) }],
    ["a path as the request ID", { ...valid, requestId: "../../etc/passwd" }],
    ["an unknown mode", { ...valid, mode: "free" }],
    ["an unknown model", { ...valid, model: "nope" }],
    ["a live model in demo mode", { ...valid, model: "nano-banana" }],
    ["a demo model in live mode", { ...valid, mode: "live" }],
    ["a ratio the model doesn't support", { ...valid, mode: "live", model: "google-imagen4-fast", aspectRatio: "21:9" }],
  ])("rejects %s", (_name, body) => {
    expect(() => parseCreateRequest(body)).toThrow();
  });

  it("hashes every setting", () => {
    const { input } = parseCreateRequest(valid);
    const hashes = [input, { ...input, prompt: "b" }, { ...input, aspectRatio: "4:3" }, { ...input, model: "x" }].map(hashInput);
    expect(new Set(hashes).size).toBe(4);
  });
});

describe("local requests only", () => {
  const check = (headers: Record<string, string>) => isLocalRequest(new Headers(headers));

  it("allows this computer's own pages", () => {
    expect(check({ host: "localhost:4320" })).toBe(true);
    expect(check({ host: "127.0.0.1:4320", origin: "http://127.0.0.1:4320" })).toBe(true);
  });

  it("refuses other sites, other ports and rebound hosts", () => {
    expect(check({ host: "localhost:4320", origin: "https://evil.example" })).toBe(false);
    expect(check({ host: "localhost:4320", origin: "http://localhost:9999" })).toBe(false);
    expect(check({ host: "evil.example:4320" })).toBe(false);
    expect(check({ host: "localhost.evil.example" })).toBe(false);
    expect(check({ host: "localhost:4320", origin: "null" })).toBe(false);
    expect(check({})).toBe(false);
  });
});
