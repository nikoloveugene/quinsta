export async function readApiJson<T>(
  response: Response,
  fallbackError: string,
): Promise<T> {
  const text = await response.text();
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error(fallbackError);
  }
  if (trimmed.startsWith("<")) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Sign in again, then try Next.");
    }
    if (response.status === 502 || response.status === 504 || response.status === 524) {
      throw new Error(
        "The server timed out before it finished that setup step. If you uploaded a file, it may already be saved. Try again.",
      );
    }
    throw new Error(
      `Quinsta could not finish that setup step. The server returned a page (${response.status}) instead of a result. Try again.`,
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackError);
  }
}
