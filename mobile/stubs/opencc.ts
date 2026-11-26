/**
 * Substitut OpenCC pour le build mobile.
 *
 * Le module WASM `@opencc` (native/ferrous-opencc-wasm) n'est pas présent
 * dans ce dépôt. Sur mobile, la conversion simplifié/traditionnel renvoie
 * simplement le texte d'origine au lieu de faire échouer le build.
 */

export default async function initOpencc(): Promise<void> {
  // Rien à initialiser : le substitut est pur JS.
}

export class TextConverter {
  constructor(_config: string) {
    // Le fichier de configuration (ex: "s2t.json") est ignoré.
  }

  convert(text: string): string {
    return text;
  }
}
