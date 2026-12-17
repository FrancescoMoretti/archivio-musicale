require('dotenv').config();
const express=require('express');
const path=require('path');
const cookieParser=require('cookie-parser');
const helmet=require('helmet');

const pool=require('./src/config/db');
const {keepAlive, errorHandler, createNotFoundHandler, createFaviconHandler}=require('express-pg-cloudinary-kit');
keepAlive(pool);//funzione di keepalive per non far andare il db (Aiven) in timeout
const {autenticaToken, autorizzaRuoli}=require('./src/middleware/auth');

const app=express();
app.set('trust proxy', 1);//mi fido di un livello di proxy (leggo l'IP dietro al proxy per un livello)
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "https://res.cloudinary.com"],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],//blocca <object> e <embed>
            baseUri: ["'self'"],//limita <base href> alla stessa origine
            formAction: ["'self'"],//i form che uso possono inviare dati solo allo stesso server in cui si trova il sito
            frameAncestors: ["'self'"],//impedisce che il sito venga incorporato in un <iframe> su un dominio esterno
            upgradeInsecureRequests: []
        }
    }
}));

const PORT=process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

//servo file statici dalla cartella /admin solo ai superadmin o admin
app.use('/admin', autenticaToken, autorizzaRuoli('admin', 'superadmin'), express.static('admin'));
//servo file statici dalla cartella /provate solo ai superadmin, admin o editor
app.use('/private', autenticaToken, autorizzaRuoli('superadmin', 'admin', 'editor'), express.static('private'));

const authRoutes=require('./src/routes/authRoutes');
app.use(authRoutes);

const utentiRoutes=require('./src/routes/utentiRoutes');
app.use(utentiRoutes);

const statisticheRoutes=require('./src/routes/statisticheRoutes');
app.use(statisticheRoutes);

const edizioniRoutes=require('./src/routes/edizioniRoutes');
app.use(edizioniRoutes);

const stampeRoutes=require('./src/routes/stampeRoutes');
app.use(stampeRoutes);

const eventiRoutes=require('./src/routes/eventiRoutes');
app.use(eventiRoutes);

const homeRoutes=require('./src/routes/homeRoutes');
app.use(homeRoutes);

//tiene font in cache per un mese
app.use('/stile/fonts', express.static('public/stile/fonts', {maxAge: '30d'}));
//serve i file statici dalla cartella public
app.use(express.static('public'));

//includo libreria per script frontend
app.use('/lib', express.static(
  path.join(path.dirname(require.resolve('express-pg-cloudinary-kit/package.json')), 'client')
));

//favicon
app.get("/favicon.ico", createFaviconHandler(path.join(__dirname, "favicon.ico")));

//endpoint da pingare per keepalive di Render
app.get('/health', (req, res)=>{
    res.sendStatus(200);
});

//404
app.use(createNotFoundHandler(path.join(__dirname, 'public')));

//handler per erorri non gestiti
app.use(errorHandler);

app.listen(PORT, ()=>{
    console.log(`Versione Node.js: ${process.version};\nServer in ascolto su porta: ${PORT};`);
});