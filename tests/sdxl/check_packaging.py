"""Build disposable resource-only packages for the package inspector."""
import hashlib
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from urllib.request import Request

ROOT = Path(__file__).resolve().parents[2]
def load(path):
    spec=importlib.util.spec_from_file_location('fixture_module',path)
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
check=load(ROOT/'scripts/check_deb.py')
worker=load(check.EXPECTED)

class ResourceTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.stage=self.root/'pkg'
        self.resources=self.stage/'opt/open-generative-ai/resources'
        self.script=self.resources/'azulejo'/check.EXPECTED.name
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(check.EXPECTED,self.script)
        self.script.chmod(0o644)  # whatever the umask is
        self.control=self.stage/'DEBIAN/control'
        self.control.parent.mkdir()

    def package(self,depends="python3 (>= 3.10), ca-certificates"):
        self.control.write_text(f"""Package: open-generative-ai
Version: 0.0.0+fixture
Architecture: all
Maintainer: Offline test <test@localhost>
Depends: {depends}
Description: Test fixture containing a Python resource only
""")
        out=self.root/'fixture.deb'
        subprocess.run(["dpkg-deb","--build","--root-owner-group",self.stage,out],
                       check=True,stdout=subprocess.DEVNULL)
        return out

    def test_correct_external_resource(self):
        version,path,digest=check.check(self.package())
        self.assertIn('fixture',version)
        self.assertTrue(path.endswith(self.script.name))
        self.assertEqual(digest,hashlib.sha256(check.EXPECTED.read_bytes()).hexdigest())

    def test_no_dependency(self):
        with self.assertRaisesRegex(ValueError,'dependency'):
            check.check(self.package('python3-minimal'))

    def test_missing_resource(self):
        self.script.unlink()
        with self.assertRaisesRegex(ValueError,'one copy'):
            check.check(self.package())

    def test_changed_resource(self):
        self.script.write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError,'permissions or bytes'):
            check.check(self.package())

    def test_unmounted_volume_never_created(self):
        missing=self.root/'unmounted'
        default=missing/'Open-Generative-AI'/'Models'
        with patch.object(worker,'DRIVE',missing),patch.object(worker,'DEFAULT',default):
            with self.assertRaisesRegex(worker.Problem,'DRIVE_UNAVAILABLE'):
                worker.open_folder(default,True)
            self.assertFalse(missing.exists())

    def test_default_folder_created_only_after_review(self):
        mount=self.root/'mounted'
        mount.mkdir()
        default=mount/'Open-Generative-AI'/'Models'
        with patch.object(worker,'DRIVE',mount),patch.object(worker,'DEFAULT',default),patch.object(worker.os.path,'ismount',return_value=True):
            fd,exists=worker.open_folder(default,False)
            os.close(fd)
            self.assertFalse(exists)
            self.assertFalse(default.exists())
            fd,exists=worker.open_folder(default,True)
            os.close(fd)
            self.assertTrue(exists and default.is_dir())

    def test_external_redirects_rejected(self):
        redir=worker.HubRedirects()
        for url in ['https://huggingface.co.example.org/data','http://huggingface.co/file',
                    'https://x@huggingface.co/file','https://huggingface.co:8123/']:
            with self.assertRaisesRegex(worker.Problem,'UNTRUSTED_REDIRECT'):
                redir.redirect_request(Request('https://huggingface.co/'),None,302,'',{},url)

if __name__=='__main__':
    unittest.main(verbosity=2)
