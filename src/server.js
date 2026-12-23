      processDueJobs().catch(() => {});
    }, schedulerIntervalMs);
    timer.unref();
    server.on('close', () => clearInterval(timer));
  }

  server.processDueJobs = processDueJobs;
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = ENV_DEFAULTS.host;
  const port = ENV_DEFAULTS.port;
  const server = createApp();
  const onListening = () => {
    const authStatus = ENV_DEFAULTS.appPassword || ENV_DEFAULTS.apiKey ? 'PROTEGIDO' : 'SIN CONTRASEÑA (solo local)';
    const displayHost = !host || host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`\n✅ SMS Empresarial Colombia listo en: http://${displayHost}:${port}`);
    console.log(`   Bind: ${host || 'dual-stack (IPv4/IPv6)'} | Proveedor: ${ENV_DEFAULTS.provider} | Datos: ${ENV_DEFAULTS.dataDir} | Acceso: ${authStatus}`);
    console.log('   Presiona Ctrl+C para detener.\n');
  };
  if (host) {
    server.listen(port, host, onListening);
  } else {
    server.listen(port, onListening);
  }

  const shutdown = (signal) => {
    console.log(`\nRecibido ${signal}, cerrando servidor de forma segura...`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
