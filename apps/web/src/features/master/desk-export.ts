export function save(filename: string, text: string, kind: string) {
  const url = URL.createObjectURL(new Blob([text], { type: kind + ";charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export function handoff(name: string, text: string) {
  return JSON.stringify({ version: 1, operation: "compose", orbi: name, text: text.trim() });
}
