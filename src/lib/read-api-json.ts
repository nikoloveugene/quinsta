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
    throw new Error(
      response.status === 401 || response.status === 403
        ? "Sign in again, then try Next."
        : "Quinsta could not finish that setup step. The server returned a page instead of a result. Try Next again.",
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackError);
  }
}
