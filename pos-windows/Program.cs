using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace SmbPos
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Contains("--self-test")) return SelfTest.Run();
            if (args.Contains("--storage-permission-probe"))
            {
                string storageRoot = Environment.GetEnvironmentVariable("SMB_POS_STORAGE_ROOT");
                if (string.IsNullOrWhiteSpace(storageRoot)) return 2;
                return SelfTest.RunStoragePermissionProbe(storageRoot);
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // UI automation uses an isolated training register so it never touches
            // a developer's saved live register, receipts, or branch queues.
            if (args.Contains("--ui-test"))
            {
                string path = Path.Combine(Path.GetTempPath(), "SMB POS UI Test", Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(path);
                Application.Run(new TillForm(new ReceiptStore(path)));
                return 0;
            }
            if (args.Contains("--ui-register-test"))
            {
                string path = Environment.GetEnvironmentVariable("SMB_POS_UI_ROOT");
                if (string.IsNullOrWhiteSpace(path))
                    path = Path.Combine(Path.GetTempPath(), "SMB POS Register UI Test", Guid.NewGuid().ToString("N"));
                var registerStore = new RegisterStore(path);
                var register = registerStore.Load();
                if (register != null && !RegisterSetupForm.Unlock(null, register, "Offline PIN for " + register.Snapshot.RegisterName))
                    return 0;
                var receipts = register == null ? new ReceiptStore(Path.Combine(path, "Training Receipts")) : registerStore.Receipts(register);
                Application.Run(new TillForm(receipts, registerStore, register));
                return 0;
            }
            bool firstInstance;
            using (var instance = new Mutex(true, @"Local\SmbPos.Windows.Preview", out firstInstance))
            {
                if (!firstInstance)
                {
                    MessageBox.Show("SMB POS is already open on this Windows account.", "SMB POS");
                    return 1;
                }
                try
                {
                    string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SMB POS");
                    var registerStore = new RegisterStore(path);
                    var register = registerStore.Load();
                    if (register != null && !RegisterSetupForm.Unlock(null, register, "Offline PIN for " + register.Snapshot.OperatorName))
                        return 0;
                    var receipts = register == null ? new ReceiptStore(Path.Combine(path, "Training Receipts")) : registerStore.Receipts(register);
                    Application.Run(new TillForm(receipts, registerStore, register));
                    return 0;
                }
                catch (Exception error)
                {
                    MessageBox.Show("The till could not start. " + error.Message, "SMB POS",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }
        }
    }
}
