import io
import pathlib
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import setup_voice as setup


class InstallerTests(unittest.TestCase):
    def test_working_voice_is_never_downloaded_or_replaced(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            model = root / "test.onnx"
            model.write_bytes(b"existing working model")
            with patch.object(setup, "verify_voice"), patch.object(setup, "download") as download:
                setup.install_voice(root, "test")
            download.assert_not_called()
            self.assertEqual(model.read_bytes(), b"existing working model")

    def test_failed_verification_never_publishes_download(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            voice = setup.VOICES[0]
            model = root / (voice + ".onnx")
            model.write_bytes(b"original")
            def download(_url, dest):
                dest.write_bytes(b"unverified")
            with patch.object(setup, "verify_voice", side_effect=ValueError), patch.object(setup, "download", side_effect=download):
                with self.assertRaises(ValueError):
                    setup.install_voice(root, voice)
            self.assertEqual(model.read_bytes(), b"original")
            self.assertEqual(list(root.iterdir()), [model])

    def test_archive_requires_all_nonempty_model_files(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "model.tar.gz"
            with tarfile.open(path, "w:gz") as archive:
                for name in setup.REQUIRED:
                    entry = tarfile.TarInfo("model/" + name)
                    entry.size = 4
                    archive.addfile(entry, io.BytesIO(b"data"))
            setup.verify_archive(path)
            path.write_bytes(b"truncated")
            with self.assertRaises(tarfile.ReadError):
                setup.verify_archive(path)
            with tarfile.open(path, "w:gz"):
                pass
            with self.assertRaises(ValueError):
                setup.verify_archive(path)


if __name__ == "__main__":
    unittest.main()
