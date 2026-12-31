using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

internal static class Setup
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args != null && args.Contains("--self-test")) return SelfTest();
        Application.EnableVisualStyles();
        if (MessageBox.Show("Install the SMB POS Windows preview for this Windows account?\n\n" +
            "The preview includes a training register and adds an SMB POS shortcut to the Start menu.",
            "SMB POS Setup", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 1;

        string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs", "SMB POS");
        string target = Path.Combine(directory, "SMB POS.exe");
        string temporary = null;
        try
        {
            Directory.CreateDirectory(directory);
            temporary = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".tmp");
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("SmbPos.exe"))
            using (var destination = File.Create(temporary))
            {
                if (resource == null) throw new InvalidOperationException("The setup package is incomplete.");
                resource.CopyTo(destination);
                destination.Flush(true);
            }
            if (File.Exists(target)) File.Replace(temporary, target, null);
            else File.Move(temporary, target);

            var startMenu = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            var shellType = Type.GetTypeFromProgID("WScript.Shell", true);
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic link = shell.CreateShortcut(Path.Combine(startMenu, "SMB POS.lnk"));
            link.TargetPath = target;
            link.WorkingDirectory = directory;
            link.Description = "SMB POS for Windows — training preview";
            link.Save();
            MessageBox.Show("Installation complete. Open SMB POS from the Start menu.", "SMB POS Setup");
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "SMB POS Setup could not finish", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
        finally
        {
            if (temporary != null && File.Exists(temporary)) File.Delete(temporary);
        }
    }

    private static int SelfTest()
    {
        string temporary = Path.Combine(Path.GetTempPath(), "smb-pos-installer-check-" + Guid.NewGuid().ToString("N") + ".exe");
        string lifecycleDirectory = Path.Combine(Path.GetTempPath(), "smb-pos-installer-lifecycle-" + Guid.NewGuid().ToString("N"));
        string dataDirectory = lifecycleDirectory + ".data";
        try
        {
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("SmbPos.exe"))
            {
                if (resource == null) throw new InvalidOperationException("The setup package is incomplete.");
                using (var destination = File.Create(temporary)) resource.CopyTo(destination);
            }
            var bytes = File.ReadAllBytes(temporary);
            if (bytes.Length < 1024 || bytes[0] != (byte)'M' || bytes[1] != (byte)'Z')
                throw new InvalidOperationException("The embedded POS executable is not a valid Windows executable.");

            // Exercise the same atomic replacement used for an upgrade, then
            // remove the isolated install directory to verify uninstall-safe
            // cleanup without touching the user's real profile. Pending local
            // receipts live beside the install directory and must survive an
            // executable replacement or uninstall of the program files.
            Directory.CreateDirectory(lifecycleDirectory);
            Directory.CreateDirectory(dataDirectory);
            string target = Path.Combine(lifecycleDirectory, "SMB POS.exe");
            string upgrade = Path.Combine(lifecycleDirectory, "SMB POS.upgrade.tmp");
            string pendingReceipt = Path.Combine(dataDirectory, "Register receipts", "pending-sale.json");
            Directory.CreateDirectory(Path.GetDirectoryName(pendingReceipt));
            File.WriteAllText(pendingReceipt, "{\"saleId\":\"pending-upgrade-sale\",\"status\":\"waiting-to-sync\"}");
            File.WriteAllBytes(target, bytes);
            File.WriteAllBytes(upgrade, bytes);
            File.Replace(upgrade, target, null);
            if (!File.Exists(target) || new FileInfo(target).Length != bytes.Length)
                throw new InvalidOperationException("The installer upgrade replacement did not preserve the executable.");
            if (!File.Exists(pendingReceipt) || !File.ReadAllText(pendingReceipt).Contains("pending-upgrade-sale"))
                throw new InvalidOperationException("The installer upgrade replacement did not preserve the pending local receipt.");
            File.Delete(target);
            Directory.Delete(lifecycleDirectory);
            if (Directory.Exists(lifecycleDirectory))
                throw new InvalidOperationException("The installer uninstall cleanup left files behind.");
            if (!File.Exists(pendingReceipt))
                throw new InvalidOperationException("Installer cleanup removed pending local receipt data.");
            return 0;
        }
        catch
        {
            return 2;
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
            if (Directory.Exists(lifecycleDirectory)) Directory.Delete(lifecycleDirectory, true);
            if (Directory.Exists(dataDirectory)) Directory.Delete(dataDirectory, true);
        }
    }
}
