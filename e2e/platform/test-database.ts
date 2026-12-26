// Imported first: the app's database module reads these when it loads.
process.env.DB_SCHEMA = process.env.E2E_DB_SCHEMA || "test_plat";
process.env.DATABASE_URL ||= "postgresql://127.0.0.1:1/none";
