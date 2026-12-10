const express=require('express');
const router=express.Router();
const fs=require('fs').promises;
const path=require('path');
const pool=require('../config/db');
const {cloudinary, upload, uploadToCloudinary}=require('../config/cloudinary');
const {autenticaToken, autorizzaRuoli, autenticaTokenMorbido}=require('../middleware/auth');
const {validaUrl, validaUrlSocial, gestioneErroriUpload, createPublicLimiter}=require('express-pg-cloudinary-kit');
const {costruisciArticoliEventi}=require('../utils/eventiHtml');
const publicLimiter=createPublicLimiter();

//endpoint per rendering server-side per pagina eventi
router.get('/eventi.html', publicLimiter, autenticaTokenMorbido('superadmin', 'admin', 'editor'), async (req, res, next)=>{
    const numeroEventi=4;//eventi mostrati di default in eventi.html
    //preparazione query
    let campiSelect="id, link_evento, link_facebook, link_instagram, titolo, descrizione, TO_CHAR(data_inizio, 'DD/MM/YYYY') AS data_inizio, TO_CHAR(data_fine, 'DD/MM/YYYY') AS data_fine";
    let mostraCodice=false;
    //se l'utente è addetto => recupero anche il codice
    if(req.addetto){
        campiSelect+=", codice";
        mostraCodice=true;
    }
    const queryEventi=`SELECT ${campiSelect} FROM eventi ORDER BY eventi.data_inizio DESC LIMIT $1`;
    const queryImmagini="SELECT evento_id, url_immagine FROM immagini_eventi WHERE evento_id=ANY($1) ORDER BY id ASC";
    try{
        const {rows:eventi}=await pool.query(queryEventi, [numeroEventi]);
        //nessun evento trovato
        if(eventi.length===0){
            return next();
        }
        //estraggo gli id degli eventi
        let ids=[];
        eventi.forEach(evento=>{
            ids.push(evento.id);
        });
        const {rows:immagini}=await pool.query(queryImmagini, [ids]);
        //associo le immagini ai rispettivi eventi
        eventi.forEach(evento=>{
            evento.immagini=[];
            immagini.forEach(img=>{
                if(img.evento_id===evento.id){
                    evento.immagini.push(img.url_immagine);
                }
            });
        });
        const articoli=costruisciArticoliEventi(eventi, mostraCodice);
        let html=await fs.readFile(path.join(__dirname, '../../public/eventi.html'), 'utf-8');
        //popolo il file html con gli eventi
        html=html.replace('<!--articoli eventi-->', ()=>articoli);
        res.set('Content-Type', 'text/html');
        return res.send(html);
    }catch(err){
        console.error("Errore nel rendering server-side di eventi.html: ", err);
        next(err);
    }
});

//endpoint per inserimento evento
router.post("/api/evento", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), upload.array("immagini"), async (req, res)=>{
    let {codice, link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine}=req.body;
    const userId=req.utente.id;//id dell'utente che sta creando il contenuto
    const files=req.files;//immagini
    //validazione server-side
    //campi obbligatori
    if(!codice || !String(codice).trim() || !titolo || !String(titolo).trim() || !descrizione || !String(descrizione).trim() || !data_inizio || !String(data_inizio).trim()){
        return res.status(400).json({
            success: false,
            message: "Campi obbligatori mancanti (codice, titolo, descrizione e data di inizio)."
        });
    }
    codice=codice.trim();
    titolo=titolo.trim();
    descrizione=descrizione.trim();
    if(isNaN(Date.parse(data_inizio))){
        return res.status(400).json({
            success: false,
            message: "Data di inizio non valida."
        });
    }
    //campi facoltativi
    if(files && files.length>2){
        return res.status(400).json({
            success: false,
            message: "Puoi caricare al massimo 2 immagini per evento."
        });
    }
    link_evento=validaUrl(link_evento);
    if(link_evento===false){
        return res.status(400).json({
            success: false,
            message: "Link all'evento non valido."
        });
    }
    link_facebook=validaUrlSocial(link_facebook, 'facebook');
    if(link_facebook===false){
        return res.status(400).json({
            success: false,
            message: "Link a Facebook non valido."
        });
    }
    link_instagram=validaUrlSocial(link_instagram, 'instagram');
    if(link_instagram===false){
        return res.status(400).json({
            success: false,
            message: "Link a Instagram non valido."
        });
    }
    if(!data_fine || !String(data_fine).trim()){
        data_fine=null;
    }else if(isNaN(Date.parse(data_fine))){
        return res.status(400).json({
            success: false,
            message: "Data di fine non valida."
        });
    }
    //controllo data_finale>data_iniziale
    if(data_fine && new Date(data_fine)< new Date(data_inizio)){
        return res.status(400).json({
            success: false,
            message: "La data di fine è antecedente alla data di inizio."
        });
    }
    let publicIds=[];//id pubblici delle immagini caricate su cloudinary
    //preparazione query
    const queryEvento=`INSERT INTO eventi(codice, link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`;
    const queryImmagine=`INSERT INTO immagini_eventi(evento_id, url_immagine) VALUES ($1, $2)`;
    const connection=await pool.connect();
    try{
        await connection.query('BEGIN');
        const result=await connection.query(queryEvento, [codice, link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine, userId]);
        const eventoId=result.rows[0].id;//id dell'evento inserito
        //caricamento delle immagini su cloudinary
        if(files && files.length>0){
            for(let i=0; i<files.length; i++){
                const file=files[i];
                const {imageUrl, publicId}=await uploadToCloudinary(file.buffer, "eventi");
                publicIds.push(publicId);
                await connection.query(queryImmagine, [eventoId, imageUrl]);
            }
        }
        await connection.query('COMMIT');
        return res.status(201).json({
            success: true,
            message: "Evento salvato con successo!"
        });
    }catch(err){
        await connection.query('ROLLBACK');
        try{
            if(publicIds.length>0){
                for(let i=0; i<publicIds.length; i++){
                    await cloudinary.uploader.destroy(publicIds[i]);
                }
                console.log("Pulizia delle immagini parzialmente caricate su Cloudinary completata.");
            }
        }catch(cloudinaryErr){
            console.error("Errore durante la pulizia di Cloudinary: ", cloudinaryErr);
        }
        console.error("Errore nell'endpoint POST evento: ", err);
        if(err.code==='23505'){//23505: entry duplicata
            return res.status(400).json({
                success: false,
                message: "Errore: il codice è già esistente."
            });
        }
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il salvataggio."
        });
    }
    finally{
        connection.release();
    }
});

//endpoint per cancellazione evento
router.delete("/api/evento/:codice", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), async (req, res)=>{
    const {codice}=req.params;
    //validazione server-side
    if(!codice || !String(codice).trim()){
        return res.status(400).json({
            success: false,
            message: "Codice non valido."
        });
    }
    //preparazione query
    const queryImmagini="SELECT i.url_immagine FROM immagini_eventi i JOIN eventi e ON i.evento_id=e.id WHERE e.codice=$1";
    const queryEventi="DELETE FROM eventi WHERE codice=$1";
    try{
        const {rows:immagini}=await pool.query(queryImmagini, [codice]);
        if(immagini.length>0){
            const publicIds=immagini.map(img=>{
                //estraggo il public_id dall'url dell'immagine
                const nomeFile=img.url_immagine.split('/').pop().split('.')[0];
                return `archivio_musicale/eventi/${nomeFile}`;
            });
            //cancello le immagini da cloudinary
            await cloudinary.api.delete_resources(publicIds);
        }
        //cancello il contenuto dal DB
        const result=await pool.query(queryEventi, [codice]);
        //le immagini si cancellano a cascata
        if(result.rowCount===0){
            return res.status(404).json({
                success: false,
                message: "Evento non presente nel database."
            });
        }else{
            return res.json({
                success: true,
                message: "Evento cancellato con successo!"
            });
        }
    }catch(err){
        console.error("Errore nell'endpoint DELETE evento: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante la cancellazione."
        });
    }
});

//endpoint per visualizzare eventi
router.get("/api/eventi", publicLimiter, autenticaTokenMorbido('superadmin', 'admin', 'editor'), async (req, res)=>{
    const {limit, offset}=req.query;
    const limite=parseInt(limit, 10) || 5;//converto in intero base 10, oppure assegno 5
    const inizio=parseInt(offset, 10) || 0;//converto in intero base 10, oppure assegno 0
    //preparazione query
    let campiSelect="id, link_evento, link_facebook, link_instagram, titolo, descrizione, TO_CHAR(data_inizio, 'DD/MM/YYYY') AS data_inizio, TO_CHAR(data_fine, 'DD/MM/YYYY') AS data_fine";
    //se l'utente è addetto => recupero anche il codice
    if(req.addetto){
        campiSelect+=", codice";
    }
    //query per prendere gli eventi da mostrare
    const queryEventi=`SELECT ${campiSelect} FROM eventi ORDER BY eventi.data_inizio DESC LIMIT $1 OFFSET $2`;
    //query per sapere se ci sono altri eventi
    const queryCount="SELECT COUNT(*)::int AS totale FROM eventi";
    const connection=await pool.connect();//uso connection perché devo fare 3 query
    try{
        const {rows:eventi}=await connection.query(queryEventi, [limite, inizio]);
        if(eventi.length===0){
            return res.status(404).json({
                success: false,
                message: "Nessun evento trovato."
            });
        }
        const eventiIds=eventi.map(evento=>evento.id);//costruisco array con id degli eventi
        //query per estrarre le immagini degli eventi da mostarre
        const queryImmagini=`SELECT evento_id, url_immagine FROM immagini_eventi WHERE evento_id=ANY($1) ORDER BY id ASC`;
        const {rows:immagini}=await connection.query(queryImmagini, [eventiIds]);
        //associo immagini al rispettivo evento
        const eventiDaMostrare=eventi.map(evento=>{
            return {
                id: evento.id,
                codice: evento.codice,
                link_evento: evento.link_evento,
                link_facebook: evento.link_facebook,
                link_instagram: evento.link_instagram,
                titolo: evento.titolo,
                descrizione: evento.descrizione,
                data_inizio: evento.data_inizio,
                data_fine: evento.data_fine,
                immagini: immagini.filter(img=>img.evento_id===evento.id).map(img=>img.url_immagine)
            };
        });
        const {rows:[{totale}]}=await connection.query(queryCount);
        const altri=inizio+eventi.length<totale;//true=>ce ne sono altri; false=>sono finiti
        return res.json({
            success: true,
            eventi: eventiDaMostrare,
            altri: altri
        });
    }catch(err){
        console.error("Errore nell'endpoint GET eventi: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il recupero degli eventi."
        });
    }finally{
        connection.release();
    }
});

//endpoint per recupero dati evento
router.get("/api/evento/:codice", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), async (req, res)=>{
    const {codice}=req.params;
    //validazione server-side
    if(!codice || !String(codice).trim()){
        return res.status(400).json({
            success: false,
            message: "Codice non valido."
        });
    }
    //preparazione query
    const queryContenuti="SELECT id, codice, link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine FROM eventi WHERE codice=$1";
    try{
        const {rows}=await pool.query(queryContenuti, [codice]);
        if(rows.length===0){
            return res.status(404).json({
                success: false,
                message: "Evento non trovato."
            });
        }
        res.json({
            success: true,
            dati: rows[0]
        });
    }catch(err){
        console.error("Errore nell'endpoint GET evento: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il recupero della risorsa."
        });
    }
});

//endpoint per aggiornamento evento
router.put("/api/evento/:codice", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), async (req, res)=>{
    const {codice}=req.params;
    let {link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine}=req.body;
    const userId=req.utente.id;//id dell'utente che sta modificando il contenuto
    //validazione server-side
    //campi obbligatori
    if(!titolo || !String(titolo).trim() || !descrizione || !String(descrizione).trim() || !data_inizio || !String(data_inizio).trim()){
        return res.status(400).json({
            success: false,
            message: "Campi obbligatori mancanti (titolo, descrizione e data di inizio)."
        });
    }
    titolo=titolo.trim();
    descrizione=descrizione.trim();
    if(isNaN(Date.parse(data_inizio))){
        return res.status(400).json({
            success: false,
            message: "Data di inizio non valida."
        });
    }
    //campi facoltativi
    link_evento=validaUrl(link_evento);
    if(link_evento===false){
        return res.status(400).json({
            success: false,
            message: "Link all'evento non valido."
        });
    }
    link_facebook=validaUrlSocial(link_facebook, 'facebook');
    if(link_facebook===false){
        return res.status(400).json({
            success: false,
            message: "Link a Facebook non valido."
        });
    }
    link_instagram=validaUrlSocial(link_instagram, 'instagram');
    if(link_instagram===false){
        return res.status(400).json({
            success: false,
            message: "Link a Instagram non valido."
        });
    }
    if(!data_fine || !String(data_fine).trim()){
        data_fine=null;
    }else if(isNaN(Date.parse(data_fine))){
        return res.status(400).json({
            success: false,
            message: "Data di fine non valida."
        });
    }
    //controllo data_finale>data_iniziale
    if(data_fine && new Date(data_fine)< new Date(data_inizio)){
        return res.status(400).json({
            success: false,
            message: "La data di fine è antecedente alla data di inizio."
        });
    }
    const query="UPDATE eventi SET link_evento=$1, link_facebook=$2, link_instagram=$3, titolo=$4, descrizione=$5, data_inizio=$6, data_fine=$7, updated_by=$8 WHERE codice=$9";
    try{
        const result=await pool.query(query, [link_evento, link_facebook, link_instagram, titolo, descrizione, data_inizio, data_fine, userId, codice]);
        if(result.rowCount===0){
            return res.status(404).json({
                success: false,
                message: "Evento non trovato."
            });
        }
        return res.json({
            success: true,
            message: "Evento aggiornato con successo!"
        });
    }catch(err){
        console.error("Errore nell'endpoint PUT evento: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante l'aggiornamento della risorsa."
        });
    }
});

//endpoint per lista immagini evento
router.get("/api/evento/:codice/immagini", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), async (req, res)=>{
    const {codice}=req.params;
    //validazione server-side
    //campi obbligatori
    if(!codice || !String(codice).trim()){
        return res.status(400).json({
            success: false,
            message: "codice non valida."
        });
    }
    //preparazione query
    const queryEvento="SELECT id FROM eventi WHERE codice=$1";
    const queryImmagini="SELECT id, url_immagine FROM immagini_eventi WHERE evento_id=$1 ORDER BY id";
    try{
        const {rows:resultEvento}=await pool.query(queryEvento, [codice]);
        //evento non trovato
        if(resultEvento.length===0){
            return res.status(404).json({
                success: false,
                message: "Evento non trovato."
            });//404: not found
        }
        //evento trovato
        const id=resultEvento[0].id;//estraggo l'id dell'evento
        const {rows:resultImmagini}=await pool.query(queryImmagini, [id]);
        //immagini trovate (vale anche se sono 0)
        return res.json({
            success: true,
            immagini: resultImmagini
        });
    }catch(err){
        console.error("Errore nell'endpoint GET evento/:codice/immagini: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il recupero delle immagini."
        });
    }
});

//endpoint per inserimento immagine evento
router.post("/api/evento/:codice/immagine", autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), upload.array('immagini'), async (req, res)=>{
    let {codice}=req.params;
    let files=req.files;//immagini
    //validazione server-side
    if(!codice || !String(codice).trim()){
        return res.status(400).json({
            success: false,
            message: "codice non valida."
        });//400: bad request
    }
    //nessuna immagine inserita
    if(!files || files.length===0){
        return res.status(400).json({
            success: false,
            message: "Nessuna immagine fornita."
        });//400: bad request
    }
    //preparazione query
    const queryEvento="SELECT id FROM eventi WHERE codice=$1";
    const queryContaImmagini="SELECT COUNT(*)::int AS numero_immagini FROM immagini_eventi WHERE evento_id=$1";
    const queryImmagini="INSERT INTO immagini_eventi (evento_id, url_immagine) VALUES($1, $2)";
    let id=null;
    try{
        const {rows:resultEvento}=await pool.query(queryEvento, [codice]);
        //evento non trovato
        if(resultEvento.length===0){
            return res.status(404).json({
                success: false,
                message: "Evento non trovato."
            });
        }
        //evento trovato
        id=resultEvento[0].id;//estraggo l'id dell'evento
        const {rows:resultContaImmagini}=await pool.query(queryContaImmagini, [id]);
        if(resultContaImmagini[0].numero_immagini+files.length>2){
            //troppe immagini
            return res.status(400).json({
                success: false,
                message: "Un evento può avere al massimo 2 immagini."
            });
        }
    }catch(err){
        console.error("Errore nell'endpoint POST evento/:codice/immagine: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il recupero dell'evento."
        });
    }
    //se ho una sola immagine
    if(files.length===1){
        let idCloudinary=null;
        try{
            //caricament su cloudinary
            const file=files[0];
            const {imageUrl, publicId}=await uploadToCloudinary(file.buffer, "eventi");
            idCloudinary=publicId;
            //query inserimento immagine
            await pool.query(queryImmagini, [id, imageUrl]);
            return res.json({
                success: true,
                message: "Immagine inserita con successo!"
            });
        }catch(err){
            try{
                if(idCloudinary){
                    await cloudinary.uploader.destroy(idCloudinary);
                    console.log("Pulizia dell'immagine parzialmente caricata su Cloudinary completata.");
                }
            }catch(cloudinaryErr){
                console.error("Errore durante la pulizia di Cloudinary: ", cloudinaryErr);
            }
            console.error("Errore nell'endpoint POST evento/:codice/immagine: ", err);
            return res.status(500).json({
                success: false,
                message: "Errore interno durante l'inserimento."
            });
        }
    }
    //se ho più immagini => uso connection
    const connection=await pool.connect();
    let publicIds=[];//id pubblici delle immagini caricate su cloudinary
    try{
        await connection.query('BEGIN');
        //caricamento delle immagini su cloudinary
        for(let i=0; i<files.length; i++){
            const file=files[i];
            const {imageUrl, publicId}=await uploadToCloudinary(file.buffer, "eventi");
            publicIds.push(publicId);
            //query inserimento immagine
            await connection.query(queryImmagini, [id, imageUrl]);
        }
        await connection.query('COMMIT');
        return res.json({
            success: true,
            message: "Immagini inserite con successo!"
        });
    }catch(err){
        await connection.query('ROLLBACK');
        try{
            if(publicIds.length>0){
                for(let i=0; i<publicIds.length; i++){
                    await cloudinary.uploader.destroy(publicIds[i]);
                }
                console.log("Pulizia delle immagini parzialmente caricate su Cloudinary completata.");
            }
        }catch(cloudinaryErr){
            console.error("Errore durante la pulizia di Cloudinary: ", cloudinaryErr);
        }
        console.error("Errore nell'endpoint POST evento/:codice/immagine: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante l'inserimento."
        });
    }finally{
        connection.release();   
    }
});

//endpoint per cancellazione immagine evento
router.delete("/api/evento/:codice/immagine/:id", autenticaToken, autorizzaRuoli("superadmin", "admin", "editor"), async (req, res)=>{
    const {codice, id}=req.params;
    //validazione server-side
    if(!codice || !String(codice).trim()){
        return res.status(400).json({
            success: false,
            message: "Codice non valida."
        });//400: bad request
    }
    if(!id || !String(id).trim()){
        return res.status(400).json({
            success: false,
            message: "Id dell'immagine non valido."
        });//400: bad request
    }
    //preparazione query
    const queryEvento="SELECT id FROM eventi WHERE codice=$1";
    let idEvento=null;
    const queryImmagine="SELECT url_immagine FROM immagini_eventi WHERE id=$1 AND evento_id=$2";
    const queryCancellazione="DELETE FROM immagini_eventi WHERE id=$1";
    try{
        const {rows:resultEvento}=await pool.query(queryEvento, [codice]);
        //evento non trovato
        if(resultEvento.length===0){
            return res.status(404).json({
                success: false,
                message: "Evento non trovato."
            });
        }
        idEvento=resultEvento[0].id;//estraggo l'id dell'evento
    }catch(err){
        console.error("Errore nell'endpoint DELETE evento/:codice/immagine/:id: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante il recupero dell'evento."
        });
    }
    //evento trovato
    try{
        const {rows:resultImmagine}=await pool.query(queryImmagine, [id, idEvento]);
        //immagine non trovata
        if(resultImmagine.length===0){
            return res.status(404).json({
                success: false,
                message: "Immagine non trovata."
            });//404: not found
        }
        //immagine trovata
        //estraggo il public_id dall'url dell'immagine ('.../v12345/campione.jpg'=>'campione')
        const nomeFile=resultImmagine[0].url_immagine.split('/').pop().split('.')[0];
        const publicId=`archivio_musicale/evento/${nomeFile}`;
        //cancello immagine da cloudinary
        await cloudinary.uploader.destroy(publicId);
        //cancello immagine dal DB
        const resultCancellazione=await pool.query(queryCancellazione, [id]);
        //cancellazione non avvenuta
        if(resultCancellazione.rowCount===0){
            return res.status(404).json({
                success: false,
                message: "Immagine non presente nel database."
            });//404: not found
        }
        //cancellazione avvenuta
        return res.json({
            success: true,
            message: "Immagine eliminata con successo"
        });
    }catch(err){
        console.error("Errore nell'endpoint DELETE evento/:codice/immagine/:id: ", err);
        return res.status(500).json({
            success: false,
            message: "Errore interno durante la cancellazione."
        });
    }
});

router.use(gestioneErroriUpload);//gestione di errori durante l'upload delle immagini

module.exports=router;