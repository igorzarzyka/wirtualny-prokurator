/** Id końca krawędzi; d3 potrafi podmienić id na obiekt węzła. */
export function linkEndId(end: string | { id: string }): string {
  return typeof end === 'string' ? end : end.id;
}
