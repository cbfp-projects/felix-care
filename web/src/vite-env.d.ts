/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_REPO_OWNER?: string;
  readonly VITE_REPO_NAME?: string;
  readonly VITE_DEFAULT_BRANCH?: string;
  readonly VITE_CONTENTS_TOKEN?: string;
  readonly VITE_HOUSEHOLD_SECRET?: string;
  readonly VITE_BASE_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
