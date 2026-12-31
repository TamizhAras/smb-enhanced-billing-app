using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace SmbPos
{
    internal static class SelfTest
    {
        private static Stream DenyWrite(string path)
        {
            throw new IOException("Simulated full or permission-denied storage.");
        }

        // Deterministic quota-like writer: permits a small prefix, then fails.
        // This exercises atomic-save cleanup without consuming a real volume.
        private sealed class QuotaStream : Stream
        {
            private readonly Stream inner;
            private long remaining;

            public QuotaStream(Stream inner, long bytes) { this.inner = inner; remaining = bytes; }
            public override bool CanRead { get { return inner.CanRead; } }
            public override bool CanSeek { get { return inner.CanSeek; } }
            public override bool CanWrite { get { return inner.CanWrite; } }
            public override long Length { get { return inner.Length; } }
            public override long Position { get { return inner.Position; } set { inner.Position = value; } }
            public override void Flush() { inner.Flush(); }
            public override long Seek(long offset, SeekOrigin origin) { return inner.Seek(offset, origin); }
            public override void SetLength(long value) { inner.SetLength(value); }
            public override int Read(byte[] buffer, int offset, int count) { return inner.Read(buffer, offset, count); }
            public override void Write(byte[] buffer, int offset, int count)
            {
                if (count > remaining)
                {
                    if (remaining > 0) inner.Write(buffer, offset, (int)remaining);
                    remaining = 0;
                    throw new IOException("Simulated local storage quota exhaustion.");
                }
                inner.Write(buffer, offset, count);
                remaining -= count;
            }
            protected override void Dispose(bool disposing)
            {
                if (disposing) inner.Dispose();
                base.Dispose(disposing);
            }
        }

        public static int RunStoragePermissionProbe(string path)
        {
            try
            {
                var store = new RegisterStore(path);
                var register = new RegisterState {
                    Api = "http://localhost:1/api", Token = "permission-probe",
                    Snapshot = new PosSnapshot {
                        RegisterId = Guid.NewGuid().ToString("D"), BranchName = "Permission probe",
                        RegisterName = "Permission probe", OperatorName = "Probe", OperatorRole = "staff",
                        Settings = new PosSettings { DiscountLimit = 0, PartialPayments = false }, Items = new PosItem[0]
                    },
                    AppliedSaleIds = new List<string>(), AttemptedSaleIds = new List<string>(),
                    Returns = new List<TillReturn>(), StockReports = new List<TillStockReport>(), ClosedShifts = new List<PosShift>()
                };
                store.Save(register);
                Console.Error.WriteLine("Storage permission probe unexpectedly wrote to a denied directory.");
                return 1;
            }
            catch (UnauthorizedAccessException)
            {
                Console.WriteLine("Storage permission probe passed: POS rejected the ACL-denied directory.");
                return 0;
            }
            catch (IOException error)
            {
                Console.WriteLine("Storage permission probe passed: POS rejected the unavailable directory (" + error.Message + ").");
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("Storage permission probe failed: " + error.Message);
                return 1;
            }
        }

        public static int Run()
        {
            var path = Path.Combine(Path.GetTempPath(), "smb-pos-check-" + Guid.NewGuid().ToString("N"));
            try
            {
                var store = new ReceiptStore(path);
                var line = new Line { Sku = "GR101", Name = "Rice", Unit = "kg", Price = 120m, Quantity = 1.25m };
                bool rejected = false;
                try { Checkout.Complete("Grocery", new[] { line }, 50m, 75m); }
                catch (InvalidOperationException) { rejected = true; }
                if (!rejected) throw new InvalidOperationException("An underpaid sale was accepted.");
                var receipt = Checkout.Complete("Grocery", new[] { line }, 50m, 100m);
                store.Save(receipt);
                line.Quantity = 20m;
                File.WriteAllText(Path.Combine(path, "corrupt-receipt.json"), "not valid receipt JSON");
                var reloaded = new ReceiptStore(path).Load().Single();
                if (reloaded.Number != receipt.Number || reloaded.Total != 150m || reloaded.Cash != 50m ||
                    reloaded.Upi != 100m || reloaded.Lines.Single().Quantity != 1.25m ||
                    !Directory.EnumerateFiles(path, "corrupt-receipt.json.corrupt-*").Any())
                    throw new InvalidOperationException("The saved receipt did not preserve the sale.");
                bool fullVolumeFailure = false;
                try
                {
                    var deniedStore = new ReceiptStore(path, DenyWrite);
                    deniedStore.Save(receipt);
                }
                catch (IOException) { fullVolumeFailure = true; }
                if (!fullVolumeFailure) throw new InvalidOperationException("A full-volume or permission failure was silently accepted.");
                var quotaDirectory = Path.Combine(path, "quota-receipts");
                var quotaStore = new ReceiptStore(quotaDirectory, target => new QuotaStream(
                    new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None), 8));
                bool quotaFailure = false;
                try { quotaStore.Save(receipt); }
                catch (IOException) { quotaFailure = true; }
                if (!quotaFailure || Directory.EnumerateFiles(quotaDirectory).Any())
                    throw new InvalidOperationException("A quota-like write failure left a partial receipt behind.");
                // Storage faults must fail visibly before a receipt can be reported as saved.
                // A file where the receipt directory should be is a deterministic, portable
                // stand-in for a denied/full local storage volume.
                var blockedDirectory = Path.Combine(path, "blocked-receipts");
                File.WriteAllText(blockedDirectory, "not a directory");
                bool storageFailure = false;
                try { new ReceiptStore(blockedDirectory); }
                catch (IOException) { storageFailure = true; }
                catch (UnauthorizedAccessException) { storageFailure = true; }
                if (!storageFailure) throw new InvalidOperationException("A storage initialization failure was silently accepted.");
                var registerStore = new RegisterStore(path);
                var register = new RegisterState {
                    Api = "http://localhost:1/api", Token = "local-test",
                    Snapshot = new PosSnapshot { RegisterId = Guid.NewGuid().ToString("D"), BranchName = "QA",
                        OperatorName = "Cashier", OperatorRole = "staff", SupervisorName = "QA Manager", Policy = "signed-policy",
                        Settings = new PosSettings { DiscountLimit = 10, PartialPayments = true }, Items = new PosItem[0], Customers = new PosCustomer[0] },
                    AppliedSaleIds = new List<string>(), AttemptedSaleIds = new List<string>(), ClosedShifts = new List<PosShift>(),
                    Returns = new List<TillReturn>(), StockReports = new List<TillStockReport>(), OpenShift = new PosShift { Id = Guid.NewGuid().ToString("D"), Movements = new List<CashMovement>() }
                };
                register.SetPin("135790");
                register.SetPin("246801", true);
                registerStore.Save(register);
                var cached = registerStore.Load();
                SnapshotValidator.Validate(cached.Snapshot, cached.Snapshot.RegisterId);
                bool malformedRejected = false;
                try
                {
                    SnapshotValidator.Validate(new PosSnapshot {
                        RegisterId = cached.Snapshot.RegisterId, Policy = "signed-policy",
                        Settings = cached.Snapshot.Settings, Items = null, Customers = new PosCustomer[0]
                    }, cached.Snapshot.RegisterId);
                }
                catch (InvalidDataException) { malformedRejected = true; }
                if (!malformedRejected) throw new InvalidOperationException("A malformed catalog snapshot was accepted.");
                var malformedPin = cached.PinHash;
                cached.PinHash = "not-base64";
                if (cached.CheckPin("135790")) throw new InvalidOperationException("A malformed cached PIN was accepted.");
                cached.PinHash = malformedPin;
                if (!cached.CheckPin("135790") || !cached.CheckPin("246801", true) || cached.CheckPin("135790", true) || !cached.CanOverride)
                    throw new InvalidOperationException("Cached permissions did not survive an offline restart.");
                var corruptPath = path + "-corrupt";
                Directory.CreateDirectory(corruptPath);
                try
                {
                    File.WriteAllText(Path.Combine(corruptPath, "register.dat"), "not encrypted register data");
                    var corruptStore = new RegisterStore(corruptPath);
                    if (corruptStore.Load() != null || !Directory.EnumerateFiles(corruptPath, "register.dat.corrupt-*").Any())
                        throw new InvalidOperationException("A corrupt register file was not quarantined safely.");
                }
                finally
                {
                    if (Directory.Exists(corruptPath)) Directory.Delete(corruptPath, true);
                }
                var sale = Checkout.Complete("QA", new[] { new Line { Sku = "TEST", Name = "Rice", Unit = "kg",
                    Quantity = 1.25m, Price = 120m, ItemId = Guid.NewGuid().ToString("D"), Quote = "saved-price" } },
                    50m, 25m, cached, new PosCustomer { Id = "customer", Name = "Registered customer" }, 10, "QA");
                store.Save(sale);
                var pending = store.Load().Single(item => item.SaleId == sale.SaleId);
                if (pending.Total != 135m || pending.Due != 60m || pending.Policy != "signed-policy" ||
                    pending.Lines.Single().Quote != "saved-price" || pending.Created == default(DateTimeOffset))
                    throw new InvalidOperationException("The offline sale did not preserve its signed price and balance.");
                using (var window = new TillForm(store))
                {
                    var handle = window.Handle;
                    window.PerformLayout();
                    if (handle == IntPtr.Zero || window.Width < 900) throw new InvalidOperationException("The till did not initialize.");
                }
                return 0;
            }
            finally
            {
                if (Directory.Exists(path))
                {
                    Directory.Delete(path, true);
                }
            }
        }
    }
}
