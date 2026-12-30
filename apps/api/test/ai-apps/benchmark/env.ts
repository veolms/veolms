/** The database of the command, named before anything reads its settings. */
process.env.FLOW_TEST_DATABASE_URL ??=
  "postgresql://veolms:veolms@localhost:5433/veolms_ai_apps_test";
if (!/_test$/u.test(new URL(process.env.FLOW_TEST_DATABASE_URL).pathname)) {
  console.error(
    "FLOW_TEST_DATABASE_URL must name a database that ends in _test: it is dropped.",
  );
  process.exit(1);
}
