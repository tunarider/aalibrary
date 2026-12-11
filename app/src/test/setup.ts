import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

// jsdom에는 canvas가 없어 getContext를 부르면 안내가 찍힌다. 기본은 null이고 시험이 필요하면 spyOn으로 바꾼다
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, writable: true, value: () => null });
