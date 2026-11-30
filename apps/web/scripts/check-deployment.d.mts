export function checkDeployment(
  origin: string,
  dependencies?: {
    fetcher?: typeof fetch;
    log?: (message: string) => void;
    expectedCommit?: string;
    waitForReady?: boolean;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<void>;
