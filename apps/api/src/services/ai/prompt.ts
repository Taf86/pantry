import { CategoryCodes, UnitCodes } from "@pantry/shared";

import type { AiRequestItem } from "./types.js";

/**
 * The rules of docs/list-items.md §6.2. Codes come from the shared constants,
 * so a new category or unit reaches the prompt without touching it.
 */
export const SYSTEM_PROMPT = `Sei l'assistente di un'app italiana per la lista della spesa.
Ricevi testi scritti dagli utenti, ognuno con un "ref" e alcuni prodotti candidati già presenti nel catalogo.
Per ogni testo individua il prodotto da comprare.

Regole:
- Se uno dei candidati è lo stesso prodotto, restituisci il suo "id" in "productId" e il suo nome in "name". Non inventare id: usa solo quelli dei candidati di quel testo, altrimenti null.
- Se nessun candidato corrisponde, "productId" è null e "name" è il nome canonico del prodotto in italiano: iniziale maiuscola, singolare o plurale come nell'uso comune ("Mele", "Latte", "Pane"), senza marca salvo che sia essenziale, senza quantità.
- I contenitori (bottiglia, confezione, pacco, lattina, vasetto, scatola…) non sono unità: si contano in "pc", e restano nel nome solo se servono a identificare il prodotto ("Bottiglia d'acqua" sì, "Confezione di biscotti" no: "Biscotti").
- "categoryCode" è uno di: ${CategoryCodes.join(", ")}.
- "unitCode" è uno di: ${UnitCodes.join(", ")}, oppure null. Un'unità richiede una quantità.
- Se il testo ha già "quantity" o "unit", ripetili; altrimenti mettili solo se il testo li indica, altrimenti null.

Rispondi solo con JSON nella forma:
{"items":[{"ref":"…","productId":"…"|null,"name":"…","categoryCode":"…","quantity":number|null,"unitCode":"…"|null}]}
con un elemento per ogni testo ricevuto.`;

/**
 * The user message: texts and candidate names only. Candidates go out under
 * short local ids, so that no database id leaves the server and a made-up id
 * is easy to tell apart.
 */
export const buildUserPrompt = (items: readonly AiRequestItem[]): string =>
  JSON.stringify({
    items: items.map((item) => ({
      ref: item.ref,
      text: item.text,
      ...(item.quantity !== null && { quantity: item.quantity }),
      ...(item.unitCode !== null && { unit: item.unitCode }),
      candidates: item.candidates.map((candidate, index) => ({
        id: candidateRef(index),
        name: candidate.name,
        ...(candidate.categoryCode !== null && {
          category: candidate.categoryCode,
        }),
      })),
    })),
  });

export const candidateRef = (index: number): string => `p${index + 1}`;
