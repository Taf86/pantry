# Spese recenti — design e piano

> Stato: **implementato**. Estende la sessione di spesa descritta in
> `docs/list-items.md` §7 e ne supera la decisione "niente archivio" (§4.3,
> §11).

## 1. Obiettivo

Chi ha finito la spesa può rivedere cosa ha comprato, lista per lista. I dati
sono in sola lettura e durano 30 giorni.

- `/shopping` mostra le spese recenti e, sopra, il pulsante "Fai la spesa".
- Ogni voce è **una sessione, cioè una lista**; il dettaglio ne mostra gli item
  acquistati.
- La pagina oggi in `/shopping` si sposta in `/shopping/trip`.

**Esempio di riferimento.** Beatrice è `Shopper` su ListaDavide e ha una sua
ListaBeatrice non condivisa. Fa la spesa su entrambe e termina. Beatrice vede
due voci, una per lista; Davide vede solo quella di ListaDavide.

## 2. Il punto di partenza

1. **`shopping_sessions` ha già una riga per lista**, con acquirente, inizio e
   fine. È la voce dello storico così com'è: mancano solo gli item.
2. **Gli item spuntati vengono eliminati in due punti**, entrambi in
   `shopping.service.ts`: `closeSessionTx`, da cui passa ogni chiusura, e
   `setItemChecked`, per la spunta tardiva su una sessione già chiusa. Vanno
   salvati in tutti e due.
3. **La pulizia a 30 giorni c'è già.** `sweepEndedSessions` elimina le
   sessioni chiuse da oltre `SHOPPING_SESSION_RETENTION_DAYS` (30) dal job
   `jobs/cleanup.ts`, ogni 6 ore. Basta agganciarsi con una FK in cascata.

## 3. Modello dati

Una sola tabella nuova, `purchased_items`; `shopping_sessions` guadagna un
indice.

| Colonna | Tipo | Note |
|---|---|---|
| `id` | text PK | `uuidv7()` generato dal server |
| `tenant_id` | text not null | FK `tenants`, restrict; sempre esplicito |
| `session_id` | text not null | FK `shopping_sessions`, **cascade** |
| `list_id` | text not null | FK composita `(list_id, tenant_id)` → `lists`, cascade |
| `name` | text not null | `products.name`, altrimenti `raw_text` |
| `category_code` | text null | FK `categories` |
| `quantity` | numeric(10,3) null | |
| `unit_code` | text null | FK `units` |
| `note` | text null | |
| `purchased_at` | timestamptz not null | `checked_at` dell'item; `now()` per una spunta tardiva |

Indici su `session_id` e `list_id`. Check su quantità e unità come in
`list_items`. Su `shopping_sessions` un indice su `list_id`: quello esistente
copre solo le sessioni aperte.

- **È una fotografia.** Nome e categoria sono copiati: rinominare un prodotto
  domani non cambia la spesa di ieri. Per questo non c'è `product_id`.
- **Il nome della lista invece è quello attuale**, letto in join.
- **L'acquirente** è `shopping_sessions.user_id`, non si ripete.
- Un item ancora `pending` alla chiusura resta con il suo `raw_text` e senza
  categoria: finisce in `other`.

La migrazione è solo additiva, quindi compatibile con il ritorno al codice
precedente di `ops/deploy.sh`.

## 4. Scrittura

Un helper `recordPurchasesTx(tx, session, rows)` in un nuovo
`services/shopping/purchases.ts`, chiamato nella stessa transazione della
cancellazione, sulle righe restituite da `DELETE … RETURNING`. Partire dalle
righe eliminate garantisce che ogni item sia salvato una volta sola, anche con
mutazioni ripetute.

| Evento | Oggi | Dopo |
|---|---|---|
| Chiusura: `completed`, `expired`, `interrupted`, `revoked` | elimina gli spuntati | li salva ed elimina |
| Spunta tardiva su sessione chiusa | elimina l'item | lo salva in quella sessione ed elimina |
| Item eliminato a mano da un editor | elimina | invariato: non è un acquisto |

Si salva per **ogni** motivo di chiusura: gli spuntati sono nel carrello anche
se la sessione scade o viene interrotta. Una spesa finita offline può quindi
completarsi più tardi, quando la coda arriva al server.

## 5. Lettura e permessi

Una sola regola, applicata sul server: **si vedono le sessioni chiuse, con
almeno un acquisto, delle liste su cui l'utente ha `Read` in questo momento.**
Vale anche per l'acquirente. Una sessione ha una sola lista, quindi o si vede
tutta o non si vede.

| Situazione | Effetto |
|---|---|
| Membro rimosso dalla lista, anche se è l'acquirente | non vede più quelle sessioni |
| Nuovo membro della lista | vede anche le spese precedenti, entro i 30 giorni |
| Lista eliminata | i suoi acquisti spariscono per tutti (cascade) |
| Account dell'acquirente eliminato | le sue spese spariscono per tutti (cascade già esistente sulla sessione) |
| Sessione senza acquisti | non compare |
| Terminata una lista sola, le altre ancora aperte | la sessione terminata si vede già |
| Lista terminata e poi ripresa | due voci distinte |

### API

| Procedura | Input | Output |
|---|---|---|
| `shopping.recent` | — | `RecentSession[]`, dalla più recente |
| `shopping.purchases` | `{ sessionId }` | `RecentSessionDetail` o `NOT_FOUND` |

```ts
RecentSession = {
  id, listId, listName, userId, userDisplayName,
  startedAt, endedAt, itemCount
}
RecentSessionDetail = RecentSession & {
  items: PurchasedItem[]
}
PurchasedItem = { id, name, categoryCode, quantity, unitCode, note, purchasedAt }
```

- Una sessione non visibile, ancora aperta, senza acquisti o inesistente
  risponde sempre `NOT_FOUND`, senza distinguere i casi.
- Item per corsia (`sort_order`) e poi per nome.
- Niente paginazione: la retention limita già le righe, e il riepilogo non
  contiene item.
- Nessuna mutazione: i dati sono in sola lettura.

## 6. Web

### 6.1 Rotte

| Rotta | Pagina |
|---|---|
| `/shopping` | nuova `RecentSessionsPage` |
| `/shopping/trip` | `ShoppingPage` attuale (scelta liste e spesa) |
| `/shopping/history/:sessionId` | nuova `SessionDetailPage` |

Chi oggi punta a `/shopping`:

| Punto | Diventa |
|---|---|
| `nav-bar.tsx`, voce di menu | resta `/shopping` |
| `nav-bar.tsx`, azione rapida con `quickClaim` | `/shopping/trip` |
| `home-page.tsx`, redirect con spesa in corso | `/shopping/trip` |
| `session-banner.tsx`, "Vai alla spesa" | `/shopping/trip` |
| `SHOPPING_PATH` (push di interruzione) | resta `/shopping` |

La push resta su `/shopping` perché un'app non ancora aggiornata non conosce
la nuova rotta. `RecentSessionsPage` mostra quindi anche `ShoppingNotices`,
dove si legge l'avviso di interruzione.

### 6.2 Pagine

**`/shopping`**: avvisi, pulsante "Fai la spesa", elenco delle sessioni. Ogni
riga porta al dettaglio e mostra nome della lista, data di fine, acquirente
("Tu" se è l'utente) e numero di prodotti. Con una spesa in corso il pulsante
dice "Continua la spesa" e accanto c'è "Termina spesa", lo stesso componente
della pagina della spesa (`EndTripButton`), con conferma. Stati di caricamento, vuoto ed errore come nelle
altre pagine; il pulsante resta usabile anche se l'elenco non si carica.

**Dettaglio**: nome della lista, data e acquirente, poi gli item raggruppati
per categoria. Righe non interattive. Link per tornare a `/shopping`.
`groupByCategory` oggi accetta solo `ListItem`: va generalizzata, non
duplicata.

**Fine spesa**: chiuse tutte le sessioni con "Termina spesa", si va a
`/shopping` (con `replace`), dove compare una voce per ogni lista con
acquisti. Se si termina una sola lista e ne restano altre, si rimane sulla
spesa. Nessun toast di successo.

### 6.3 Cache, offline, realtime

Chiavi `["shopping", "recent"]` e `["shopping", "recent", sessionId]`,
persistite come le altre query: ciò che è già stato aperto si rilegge offline.
"Invalidare `recent`" vale per entrambe, per prefisso.

| Quando | Cosa fare |
|---|---|
| `shoppingEnd` riuscita | invalidare `recent` |
| Spunta con risposta `null` (possibile spunta tardiva) | invalidare `recent` |
| Evento `session.ended` | invalidare `recent`, così si aggiorna anche Davide |
| Riconnessione | invalidare `recent` |
| `list.updated` | invalidare `recent` (nome della lista) |
| `list.deleted`, `list.member.changed` sull'utente, uscita o eliminazione proprie | **rimuovere** dalla cache voci e dettagli di quella lista, poi invalidare `recent` |

L'ultima riga conta per i permessi: invalidare non basta, perché offline
resterebbero leggibili gli item di una lista revocata. Se all'utente cambia
solo il ruolo, e `Read` resta, non serve rimuovere nulla.

**Terminata offline**: la spesa non è ancora sul server. Finché ci sono
`shoppingEnd` in coda (`endingSessionIds`), `/shopping` mostra "La spesa appena
terminata comparirà quando torna la rete".

## 7. Pulizia

Nessun nuovo job: `sweepEndedSessions` elimina già le sessioni a 30 giorni
dalla fine e la cascade porta via i `purchased_items`. La durata resta quella
di `SHOPPING_SESSION_RETENTION_DAYS`. Va aggiunto il test che lo dimostra e
aggiornato il commento della costante, che ora governa anche lo storico.

## 8. Fasi

Tre sessioni di lavoro, in ordine. Ognuna è rilasciabile da sola.

### Fase 1 — Salvataggio

Dopo il rilascio lo storico comincia ad accumularsi, senza cambiamenti
visibili.

- [x] `db/schema/purchased-items.ts`, export in `schema/index.ts`, indice su
      `list_id` in `shopping-sessions.ts`
- [x] Migrazione con `pnpm db:generate`
- [x] `purchases.ts` con `recordPurchasesTx`, usato da `closeSessionTx` e
      `setItemChecked`
- [x] Commento di `SHOPPING_SESSION_RETENTION_DAYS`
- [x] Aggiornare `docs/list-items.md`: §2 (storico acquisti), §4.3, §4.4, §7.2,
      §7.3, §11

Test (`shopping.test.ts`, `schema.test.ts`):

- [x] acquisti salvati per ciascuno dei quattro motivi di chiusura; i non
      spuntati restano in lista e non vengono salvati
- [x] con più liste, ogni item finisce nella sessione della sua lista
- [x] spunta tardiva salvata una volta sola, anche se ripetuta
- [x] rinominare il prodotto non cambia l'acquisto; item `pending` salvato con
      il `raw_text`
- [x] `sweepEndedSessions` elimina gli acquisti oltre i 30 giorni e conserva
      gli altri

### Fase 2 — API di lettura

- [x] Schemi e tipi in `packages/shared/src/schemas/shopping.ts`
- [x] `recentSessions` e `sessionPurchases` in `purchases.ts`
- [x] `shopping.recent` e `shopping.purchases` nel router

Test (nuovo `shopping-history.test.ts`):

- [x] l'esempio di §1: Beatrice vede due sessioni, Davide una
- [x] ogni riga della tabella di §5
- [x] `NOT_FOUND` per un estraneo, per un altro tenant, per una sessione aperta
      o senza acquisti e per un id inesistente

### Fase 3 — Web

- [x] Rotte e punti di ingresso (§6.1)
- [x] `recent-sessions-page.tsx`, `session-detail-page.tsx`, hook
      `use-recent-sessions.ts`
- [x] Navigazione a fine spesa
- [x] Chiavi, invalidazioni e rimozioni (§6.3) in `keys.ts`, `mutations.ts`,
      `socket.ts`
- [x] Testi in `it.json` e `en.json`

Test e verifica:

- [x] unit: invalidazione su `session.ended`, rimozione di voci e dettagli alla
      revoca, raggruppamento per categoria
- [x] nel browser con due utenti: l'esempio di §1, fine spesa offline e
      ritorno online, azione rapida della navbar, revoca con il dettaglio
      aperto
- [ ] su un dispositivo: il link della push di interruzione

Chiusura di ogni fase: `pnpm check-types`, `pnpm lint`, `pnpm test`,
`pnpm format:check`.

## 9. Decisioni

Presa:

- **Una voce per sessione, senza raggruppare le liste dello stesso giro.** Chi
  fa la spesa su più liste trova una voce per ciascuna. Un raggruppamento
  aggiunto in futuro non potrebbe unire in modo affidabile le sessioni già
  salvate.

Confermate:

1. **Conta il permesso attuale**, non quello al momento della spesa. Se Davide
   rimuove Beatrice dalla lista, lei non vede più quegli acquisti.
2. **Eliminare una lista elimina i suoi acquisti**, anche per chi li ha fatti:
   senza lista non c'è un permesso `Read` da verificare.
3. **Anche le spese scadute o interrotte** entrano nello storico.
4. **Le sessioni senza acquisti** non compaiono.

## 10. Fuori ambito

Modifica o eliminazione dello storico, "ricompra", statistiche, prezzi e
travaso verso la dispensa. Le spese concluse prima della fase 1 non sono
recuperabili: i loro item sono già stati eliminati.
