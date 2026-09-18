export type PreparedTextFileRewrite = {
  path: string;
  before: string;
  after: string;
  expectedModifiedAtMs: number | null;
  expectedSize: number;
  replacementCount: number;
};

export type SavedTextFile = {
  path: string;
  content: string;
  modifiedAtMs: number | null;
  size: number;
};

type TextFileWriter<TSaved extends SavedTextFile> = (
  path: string,
  content: string,
  expectedModifiedAtMs: number | null,
  expectedSize: number,
) => Promise<TSaved>;

export type RewriteRollbackFailure = {
  path: string;
  error: unknown;
};

export class FileRewriteTransactionError extends Error {
  readonly causeError: unknown;
  readonly appliedPaths: string[];
  readonly rollbackFailures: RewriteRollbackFailure[];

  constructor(causeError: unknown, appliedPaths: string[], rollbackFailures: RewriteRollbackFailure[]) {
    super("A file rewrite failed and the transaction was rolled back.");
    this.name = "FileRewriteTransactionError";
    this.causeError = causeError;
    this.appliedPaths = appliedPaths;
    this.rollbackFailures = rollbackFailures;
  }
}

export async function applyTextFileRewriteTransaction<TSaved extends SavedTextFile>(
  operations: PreparedTextFileRewrite[],
  writeFile: TextFileWriter<TSaved>,
) {
  const applied: Array<{ operation: PreparedTextFileRewrite; saved: TSaved }> = [];

  try {
    for (const operation of operations) {
      const saved = await writeFile(
        operation.path,
        operation.after,
        operation.expectedModifiedAtMs,
        operation.expectedSize,
      );
      applied.push({ operation, saved });
    }
  } catch (causeError) {
    const rollbackFailures: RewriteRollbackFailure[] = [];
    for (const item of [...applied].reverse()) {
      try {
        await writeFile(
          item.operation.path,
          item.operation.before,
          item.saved.modifiedAtMs,
          item.saved.size,
        );
      } catch (error) {
        rollbackFailures.push({ path: item.operation.path, error });
      }
    }
    throw new FileRewriteTransactionError(
      causeError,
      applied.map((item) => item.operation.path),
      rollbackFailures,
    );
  }

  return applied.map((item) => item.saved);
}
