export async function loadDevWhenEnabled<T>(
  development: boolean,
  search: string,
  load: () => Promise<T>,
): Promise<T | undefined> {
  if (development || new URLSearchParams(search).get("dev") === "1") {
    return load();
  }
}
