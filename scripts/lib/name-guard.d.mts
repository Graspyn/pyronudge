/** The listed names (other games, studios, films, brands) found in a text, lower-cased; empty when there are none. */
export interface Denylist {
  phrases: string[];
  heads: string[];
  maxWords?: number;
}
export function findNames(text: string, cache?: Map<string, string>, denylist?: Denylist): string[];
export function denylistOf(names: string[], maxWords?: number): Denylist;
export function words(text: string): string[];
export function hashesFor(name: string): { phrase: string; head: string; joined?: string };
export function sha256(s: string): string;
