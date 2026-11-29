/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" opens real tel: links instead of the mocked call screen. */
  readonly VITE_USE_TEL?: string;
}
