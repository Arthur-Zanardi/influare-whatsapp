const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const cors = require('cors');

const app = express();
app.use(cors()); 

const client = new Client({
    // LocalAuth cria uma pasta oculta '.wwebjs_auth' para manter a sessão salva
    authStrategy: new LocalAuth(),
    puppeteer: { 
        headless: true,
        // Flags úteis para rodar o Chromium liso no Linux
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    } 
});

let qrCodeDataURL = null;
let isConnected = false;

// Gera o QR Code e guarda na memória
client.on('qr', async (qr) => {
    console.log('QR Code recebido do WhatsApp.');
    qrCodeDataURL = await qrcode.toDataURL(qr);
});

// Confirma a autenticação
client.on('ready', () => {
    console.log('WhatsApp conectado com sucesso!');
    isConnected = true;
    qrCodeDataURL = null; 
});

// Escuta todas as mensagens recebidas
client.on('message', async msg => {
    // Como a premissa é apenas INPUT, vamos focar em ler e logar
    console.log(`[Nova Mensagem] De: ${msg.from} | Corpo: ${msg.body}`);
    
    // Futuramente, aqui você fará um POST para a API oficial do Influare
    // repassando o 'msg.body' para o endpoint de Captura Rápida.
});

client.initialize();

// Rota que o seu front-end em Next.js vai chamar
app.get('/api/conectar-whatsapp', (req, res) => {
    if (isConnected) {
        return res.json({ sucesso: true, mensagem: 'Já autenticado!' });
    }
    if (qrCodeDataURL) {
        return res.json({ sucesso: true, qr: qrCodeDataURL });
    }
    res.json({ sucesso: false, status: 'loading', mensagem: 'Iniciando cliente, tente novamente em alguns segundos.' });
});

const PORT = 3001;
app.listen(PORT, () => {
    console.log(`Microsserviço do WhatsApp rodando na porta ${PORT}`);
});