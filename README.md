# Archivio musicale Luca Moretti

Applicazione web full-stack per la digitalizzazione e la consultazione pubblica dell'Archivio musicale Luca Moretti: edizioni, manoscritti, stampe, fotografie ed eventi correlati, con un'area riservata per la gestione dei contenuti da parte di utenti autorizzati.
**Online** su: [archivio-musicale-luca-moretti.onrender.com](https://archivio-musicale-luca-moretti.onrender.com/)

## Indice

- [Panoramica](#panoramica)
- [Stack tecnologico](#stack-tecnologico)
- [Architettura](#architettura)
- [Struttura del progetto](#struttura-del-progetto)
- [Ruoli e permessi](#ruoli-e-permessi)
- [Funzionalità](#funzionalità)
- [API](#api)
- [Sicurezza](#sicurezza)
- [Font e icone](#font-e-icone)
- [Licenza](#licenza)

## Panoramica

Il sito espone al pubblico il catalogo dell'Archivio musicale Luca Moretti (edizioni/manoscritti, stampe, eventi) e offre un'area riservata dove operatori autorizzati (editor, admin, superadmin) possono inserire, modificare e cancellare i contenuti, gestire gli utenti e monitorare le modifiche apportate ai contenuti.

Il server applicativo è ospitato su **Render** (Francoforte, UE); i dati testuali sono conservati in un database PostgreSQL ospitato su **Aiven** (Amsterdam, UE), mentre le immagini sono gestite tramite **Cloudinary**.

## Stack tecnologico

**Backend**
- Node.js + Express 5
- JWT (`jsonwebtoken`) per l'autenticazione via cookie `httpOnly`
- `bcryptjs` per verifica delle password in fase di login
- `dotenv` per la configurazione
- Moduli comuni (pool PostgreSQL su Aiven, config Cloudinary/multer, validazione escaping HTML, hashing delle password in fase di salvataggio, rate limiting e slider di immagini) sono estratti dalla libreria: ['express-pg-cloudinary-kit'](https://github.com/FrancescoMoretti/express-pg-cloudinary-kit)

**Frontend**
- HTML, CSS, JavaScript vanilla
- Costruzione dinamica del DOM lato client tramite fetch verso le API, affiancata dal rendering server-side del contenuto testuale (schede di dettaglio, lista delle edizioni/manoscritti, ultimi eventi, conteggio delle schede e preview delle ultime aggiunte in home) e dei meta tag SEO, così i dati sono già presenti nell'HTML restituito ai crawler

**Hosting**
- Applicazione Node.js in produzione su **Render**

## Architettura

```mermaid
flowchart LR

    subgraph "Utenti"
        Viewer(["visualizzatore"])
        Admin(["operatore (editor/admin/superadmin)"])
    end

    subgraph "Server Node.js/Express (Render)"
        S_public["/public"]
        S_private["/private (editor)"]
        S_admin["/admin (admin/superadmin)"]
        API["API REST (/api/...)"]
    end

    subgraph "Storage"
        Aiven[("Dati testuali (Aiven)")]
        Cloudinary[("Immagini (Cloudinary)")]
    end

    Viewer -- "Richiesta pagine/contenuti" --> S_public
    Admin -- "Login" --> API
    Admin -- "Inserimento/modifica/cancellazione contenuti" --> S_private
    Admin -- "Gestione utenti e monitoraggio" --> S_admin
    S_private --> API
    S_admin --> API
    API -- "Query (lettura/scrittura)" --> Aiven
    API -- "Upload/cancellazione immagini" --> Cloudinary
    S_public -- "Query (lettura)" --> Aiven
    S_public -- "Dati risorsa + url immagini" --> Viewer
    Viewer -. "Download immagini" .-> Cloudinary

    classDef viewer fill:#ececff,stroke:#9370db,stroke-width:2px, color:#1a1a1a;
    classDef admin fill:#ffebee,stroke:#c62828,stroke-width:2px, color:#1a1a1a;
    classDef cloud fill:#fff3e0,stroke:#f57c00,stroke-width:2px, color:#1a1a1a;
    classDef db fill:#e8f5e9,stroke:#388e3c,stroke-width:2px, color:#1a1a1a;

    class Viewer viewer;
    class Admin admin;
    class S_admin,S_private admin;
    class S_public viewer;
    class Cloudinary cloud;
    class Aiven db;
```

## Struttura del progetto

```
├── index.js                            # entry point del server Express
├── database/
│   ├── schema.sql                      # definizione delle tabelle
├── src/
│   ├── config
│   │   ├── db.js                       # crea pool PosgreSQL (Aiven, SSL)
│   │   └── cloudinary.js               # configura Cloudinary + multer
│   ├── middleware/
│   │   └── auth.js                     # autenticazione JWT, accesso per ruolo
│   ├── utils/
│   │   ├── eventiHtml.js               # costruzione html degli articoli per gli eventi (rendering server-side)
│   │   ├── paginazioneListeHtml.js     # costruzione dei numeri di pagina (in forma compatta) per le liste
│   │   └── ultimeAggiunteHtml.js       # costruzione delle card di preview per le ultime 3 schede
│   └── routes/
│       ├── authRoutes.js               # login, logout, sessione (/api/me)
│       ├── homeRoutes.js               # rendering server-side della home e redirect da '/index.html' a '/'
│       ├── utentiRoutes.js             # CRUD utenti, cambio password
│       ├── edizioniRoutes.js           # CRUD edizioni/manoscritti, rendering server-side di schede e lista edizioni
│       ├── stampeRoutes.js             # CRUD stampe/fotografie, rendering server-side di schede e lista stampe
│       ├── eventiRoutes.js             # CRUD eventi, rendering server-side
│       └── statisticheRoutes.js        # statistiche, monitoraggio, sitemap
├── public/                             # area pubblica
├── private/                            # area riservata editor
└── admin/                              # area riservata admin/superadmin
```
> Validazione, hashing, keepalive del DB, gestione errori upload, rate limiting, escaping HTML lato client, slider immagini, error handler generico, gestore 404, gestore del favicon e gestore del filtro per barre di ricerca sono forniti da [`express-pg-cloudinary-kit`](https://github.com/FrancescoMoretti/express-pg-cloudinary-kit), installata come dipendenza.

## Ruoli e permessi

| Ruolo | Consultazione pubblica | Inserimento/modifica contenuti | Gestione utenti |
|---|---|---|---|
| Visitatore (non autenticato) | ✅ | ❌ | ❌ |
| `editor` | ✅ | ✅ | ❌ |
| `admin` | ✅ | ✅ | ✅ (solo `editor`) |
| `superadmin` | ✅ | ✅ | ✅ (`admin` ed `editor`) |

L'autenticazione avviene tramite JWT firmato, salvato in un cookie `httpOnly`; il ruolo è incluso nel payload e verificato ad ogni richiesta protetta.

## Funzionalità

- Catalogo pubblico di edizioni/manoscritti e stampe, con ricerca per autore/titolo
- Schede di dettaglio con galleria immagini (slider per contenuti con più immagini)
- Sezione eventi, con link opzionali al sito ufficiale, Facebook e Instagram (validati lato server)
- Area riservata per operatori: inserimento, modifica e cancellazione di edizioni, stampe ed eventi, con upload multiplo di immagini su Cloudinary
- Area amministrativa: creazione/cancellazione utenti, monitoraggio di chi ha creato/modificato ciascun contenuto, correzione massiva automatica di descrizioni/note (punteggiatura mancante)
- Generazione dinamica di `sitemap.xml` per la SEO
- Rendering server-side dei contenuti testuali delle pagine dinamiche (schede di dettaglio, lista edizioni/manoscritti, eventi, home) e dei relativi meta tag, per una migliore indicizzazione
- Redirect automatico post-login in base al ruolo dell'utente

## API

Gli endpoint `/api/...` restituiscono JSON nella forma `{ success, message, ... }`; fanno eccezione la sitemap (XML) e le pagine renderizzate lato server (HTML), elencate sotto.

**Autenticazione** (`authRoutes.js`)
| Metodo | Endpoint | Accesso |
|---|---|---|
| GET | `/accedi` | pubblico (redirige se già autenticato) |
| POST | `/api/login` | pubblico (rate-limited) |
| POST | `/api/logout` | pubblico |
| GET | `/api/me` | autenticato |

**Utenti** (`utentiRoutes.js`)
| Metodo | Endpoint | Accesso |
|---|---|---|
| POST | `/api/utente` | admin, superadmin |
| GET | `/api/utenti` | admin, superadmin |
| DELETE | `/api/utente/:id` | admin, superadmin |
| PATCH | `/api/utente/password` | autenticato (utente stesso) |

**Edizioni / Stampe / Eventi** (schema identico per le tre risorse)
| Metodo | Endpoint | Accesso |
|---|---|---|
| GET | `/api/edizioni`, `/api/stampe`, `/api/eventi` | pubblico (dettagli extra se autenticato) |
| GET | `/api/edizione/:collocazione`, `/api/stampa/:collocazione`, `/api/evento/:codice` | pubblico (dettagli extra se autenticato) |
| POST | `/api/edizione`, `/api/stampa`, `/api/evento` | editor, admin, superadmin |
| PUT | `/api/edizione/:collocazione`, `/api/stampa/:collocazione`, `/api/evento/:codice` | editor, admin, superadmin |
| DELETE | `/api/edizione/:collocazione`, `/api/stampa/:collocazione`, `/api/evento/:codice` | editor, admin, superadmin |
| PATCH | `/api/edizioni` | admin, superadmin (correzione massiva) |

**Statistiche e utilità** (`statisticheRoutes.js`)
| Metodo | Endpoint | Accesso |
|---|---|---|
| GET | `/api/conta-reperti` | pubblico |
| GET | `/api/monitor-contenuti` | admin, superadmin |
| GET | `/sitemap.xml` | pubblico |
| GET | `/health` | pubblico (usato per keepalive Render) |
| GET | `/index.html` | pubblico (redirect da '/index.html' a '/')

**Pagine renderizzate lato server** (`homeRoutes.js`, `eventiRoutes.js`, `edizioniRoutes.js`, `stampeRoutes.js`)
| Metodo | Endpoint | Accesso |
|---|---|---|
| GET | `/` | pubblico (conteggio schede, preview ultime aggiunte e ultimi eventi; codice evento solo se autenticato) |
| GET | `/eventi.html` | pubblico (codice evento solo se autenticato) |
| GET | `/edizione.html?collocazione=...`, `/stampa.html?collocazione=...` | pubblico (meta tag SEO, titolo e scheda testuale) |
| GET | `/lista_edizioni.html`, `/lista_edizioni.html?pagina=N` | pubblico (elenco paginato con link alle schede e numeri di pagina) |
| GET | `/lista_stampe.html`, `/lista_stampe.html?pagina=N` | pubblico (elenco paginato con link alle schede e numeri di pagina) |

Per home ed eventi, se non ci sono eventi viene servito il file statico e lo script li carica tramite le API. La home fa lo stesso anche in caso di errore.
Nelle liste le miniature delle immagini vengono aggiunte dallo script dopo il caricamento.

## Sicurezza

Il progetto adotta le seguenti misure, introdotte e verificate iterativamente durante lo sviluppo:

- **Query parametrizzate** ovunque: nessuna concatenazione di stringhe SQL, protezione da SQL injection;
- **Escaping HTML lato client** (`escapeHTML`) su tutti i dati generati dall'utente prima dell'inserimento via `innerHTML`, per prevenire XSS stored;
- **Escaping HTML lato server** (`escapeHTML`) su tutti i dati inseriti nelle pagine renderizzate lato server, con `String.replace` in forma di funzione per evitare che sequenze speciali nel testo (es. `$&`) vengano interpretate;
- **Gestione centralizzata degli errori non previsti**: un error handler globale intercetta le eccezioni non gestite nelle rotte e risponde con un JSON uniforme (500), invece di lasciare la richiesta senza risposta.
- **Validazione URL** (`validaUrl`/`validaUrlSocial`) su tutti i link facoltativi, con controllo esplicito del protocollo (`http`/`https`) e, per i social, del dominio effettivo;
- **Password**: hashing con `bcrypt` (mai salvate in chiaro); requisiti minimi di robustezza (lunghezza, varietà di caratteri, assenza di dati personali riconoscibili) applicati al cambio password, obbligatorio al primo accesso;
- **Blocco account**: dopo 3 tentativi di login falliti l'account viene bloccato temporaneamente, con backoff esponenziale sui blocchi consecutivi (15 min, 1h, 4h... fino a un tetto di 24h), a mitigazione di attacchi di forza bruta mirati a un singolo utente;
- **Mitigazione dei side-channel temporali sul login**: anche quando l'email non risulta registrata viene comunque eseguito un confronto bcrypt "fantasma", per non lasciare trapelare dai tempi di risposta quali indirizzi email sono effettivamente censiti nel sistema;
- **Sessioni**: JWT in cookie `httpOnly`, `sameSite: Lax`, `secure` in produzione, scadenza a 1 ora, invalidazione forzata (nuovo login richiesto) dopo il cambio password;
- **Rate limiting** sul login (10 tentativi/15 min per IP, i tentativi riusciti non vengono conteggiati), con `trust proxy` configurato per leggere correttamente l'IP reale dietro un eventuale reverse proxy;
- **Upload immagini**: whitelist di tipi MIME, limite di dimensione (5MB) e di numero di file, gestione centralizzata degli errori di upload;
- **Autorizzazione granulare per ruolo** su ogni endpoint sensibile, con una variante "morbida" per esporre/nascondere campi (es. collocazione) in base al ruolo di chi consulta;
- **Header anti-cache** sulle risposte autenticate, per evitare che pagine riservate restino accessibili dalla cache del browser dopo il logout;
- **Content Security Policy** (via Helmet), che limita script, stili e immagini alle sole origini attese, come ulteriore barriera in caso di XSS;

## Font e icone

Font (EB Garamond, Ubuntu) e icone (Material Symbols) sono serviti localmente da `public/stile/fonts/`, senza richieste a servizi esterni. I file `.woff2` sono stati convertiti dai caratteri originali e ridotti ai soli caratteri latini. Licenze: SIL OFL 1.1, Ubuntu Font Licence 1.0 e Apache 2.0, con i relativi testi nella stessa cartella.

## Licenza

Codice pubblicato solo a scopo dimostrativo/portfolio. Tutti i diritti riservati — vedi [LICENSE](./LICENSE).

**Autore:** Francesco Moretti ([@FrancescoMoretti](https://github.com/FrancescoMoretti))