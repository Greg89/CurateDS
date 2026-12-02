export function checkDeployment(
  origin: string,
  dependencies?: {
    fetcher?: typeof fetch;
    log?: (message: string) => void;
    expectedCommit?: string;
    apiOrigin?: string;
    expectedApiCommit?: string;
    waitForReady?: boolean;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<void>;
