'use strict';

require('dotenv').config({ quiet: true });

const config = {
  botToken: String(process.env.BOT_TOKEN || '').trim(),
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  tunnel: String(process.env.TUNNEL || 'true').toLowerCase() !== 'false',
  tunnelSubdomain: String(process.env.TUNNEL_SUBDOMAIN || '').trim() || undefined,
  demo: String(process.env.ALLOW_DEMO || 'false').toLowerCase() === 'true',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 12,
  _publicUrl: String(process.env.PUBLIC_URL || '').trim().replace(/\/$/, ''),
  botUsername: '',

  getPublicUrl() {
    return this._publicUrl;
  },
  setPublicUrl(url) {
    this._publicUrl = String(url || '').trim().replace(/\/$/, '');
  },
};

module.exports = config;
