/** Id końca krawędzi podanego jako samo id albo jako obiekt węzła. */
export function linkEndId(end: string | { id: string }): string {
  return typeof end === 'string' ? end : end.id;
}
