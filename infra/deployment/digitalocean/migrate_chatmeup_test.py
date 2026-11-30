import importlib.util, tempfile, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('migration',Path(__file__).with_name('migrate-chatmeup.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class MigrationTest(unittest.TestCase):
 def test_preserves_credentials_and_adds_only_origins(self):
  with tempfile.TemporaryDirectory() as d:
   c=Path(d)/'compose.env';r=Path(d)/'runtime.env'
   c.write_text('MASANAWA_API_HOST=api.masanawa.com\nPOSTGRES_DB=masanawa\n')
   r.write_text('MASANAWA_WEB_ALLOWED_ORIGINS=https://app.masanawa.com\nMASANAWA_WHATSAPP_SESSION_KEY=fixture-key\n')
   c.chmod(0o600);r.chmod(0o600)
   backup=m.migrate(c,r)
   self.assertIn('POSTGRES_DB=masanawa',c.read_text());self.assertIn('MASANAWA_API_HOST=api.masanawa.com',c.read_text())
   self.assertIn('https://app.masanawa.com,https://ourmandate.online,https://app.ourmandate.online,https://app.chatmeup.online',r.read_text())
   self.assertIn('MASANAWA_WHATSAPP_SESSION_KEY=fixture-key',r.read_text())
   self.assertTrue((backup/'runtime.env').exists())
   m.migrate(c,r)
   values=dict(x.split('=',1) for x in r.read_text().splitlines())
   self.assertEqual(values['MASANAWA_WEB_ALLOWED_ORIGINS'].count('https://ourmandate.online'),1)
   self.assertEqual(values['MASANAWA_WEB_BASE_URL'],'https://app.chatmeup.online')
 def test_web_release_preserves_api_and_external_callbacks(self):
  with tempfile.TemporaryDirectory() as d:
   c=Path(d)/'compose.env';r=Path(d)/'runtime.env'
   c.write_text('MASANAWA_API_HOST=api.masanawa.com\n')
   r.write_text('MASANAWA_NGN_CALLS_ENABLED=false\nMASANAWA_OPS_ADMIN_GRANTS_JSON=preserved-fixture\nMASANAWA_PUBLIC_BASE_URL=https://api.masanawa.com\nMASANAWA_BILLING_REDIRECT_URL=https://app.masanawa.com/?tab=wallet\nMASANAWA_WEB_ALLOWED_ORIGINS=https://app.masanawa.com\n')
   c.chmod(0o600);r.chmod(0o600)
   m.migrate(c,r,web_only=True)
   v=dict(x.split('=',1) for x in r.read_text().splitlines())
   self.assertEqual(v['MASANAWA_PUBLIC_BASE_URL'],'https://api.masanawa.com')
   self.assertEqual(v['MASANAWA_NGN_CALLS_ENABLED'],'false')
   self.assertEqual(v['MASANAWA_OPS_ADMIN_GRANTS_JSON'],'preserved-fixture')
   self.assertEqual(v['MASANAWA_BILLING_REDIRECT_URL'],'https://ourmandate.online/?tab=wallet')
   r.write_text(r.read_text().replace('https://app.chatmeup.online/?tab=wallet','https://external.example/return'))
   m.migrate(c,r,web_only=True)
   self.assertIn('https://external.example/return',r.read_text())
if __name__=='__main__':unittest.main()
