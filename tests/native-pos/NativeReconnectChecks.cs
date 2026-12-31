using System;
using System.Collections.Generic;
using System.Drawing.Printing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using SmbPos;

internal static class SyncQa
{
    private static IEnumerable<Control> All(Control root) {
        foreach (Control child in root.Controls) { yield return child; foreach (var nested in All(child)) yield return nested; }
    }

    private static void Check(bool condition, string error) { if (!condition) throw new Exception(error); }

    private static void Wait(Func<bool> wanted, string error) {
        var deadline = DateTime.UtcNow.AddSeconds(20);
        while (true) {
            try { if (wanted()) return; } catch (IOException) { }
            Application.DoEvents();
            if (DateTime.UtcNow > deadline) throw new Exception(error);
            Thread.Sleep(30);
        }
    }

    [STAThread]
    public static void Main() {
        string api = Environment.GetEnvironmentVariable("POS_QA_API") ?? "http://127.0.0.1:45441/api";
        string registerName = Environment.GetEnvironmentVariable("POS_QA_REGISTER_NAME") ?? ("Windows reconnect QA " + Guid.NewGuid().ToString("N"));
        string username = Environment.GetEnvironmentVariable("POS_QA_USERNAME") ?? "admin";
        string password = Environment.GetEnvironmentVariable("QE_TEST_PASSWORD") ?? "admin123";
        var login = RegisterApi.Request<PosLogin>(api, "/auth/login", null,
            new { username, password }).GetAwaiter().GetResult();
        string branchId = Environment.GetEnvironmentVariable("POS_QA_BRANCH_ID") ?? login.User.BranchId;
        var pair = RegisterApi.Request<PosPair>(api, "/pos/branches/" + branchId + "/registers", login.Token,
            new { name = registerName }).GetAwaiter().GetResult();
        var state = new RegisterState {
            Api = api, Token = pair.Token, SyncPaused = true,
            AppliedSaleIds = new List<string>(), AttemptedSaleIds = new List<string>(),
            ClosedShifts = new List<PosShift>(), Returns = new List<TillReturn>(), StockReports = new List<TillStockReport>(),
            OpenShift = new PosShift { Id = Guid.NewGuid().ToString("D"), Movements = new List<CashMovement>() }
        };
        state.Snapshot = RegisterApi.Snapshot(state).GetAwaiter().GetResult();
        var stockItem = state.Snapshot.Products().First(p => p.Stock.HasValue && !p.Measured);
        var serviceItem = state.Snapshot.Products().FirstOrDefault(p => p.Stock == null);
        var original = state.Snapshot.Items.First(p => p.Id == stockItem.ItemId).Stock;
        var lines = new List<Line> {
            new Line { ItemId = stockItem.ItemId, Quote = stockItem.Quote, Name = stockItem.Name, Unit = stockItem.Unit, Price = stockItem.Price, Quantity = 1 },
        };
        if (serviceItem != null) lines.Add(new Line { ItemId = serviceItem.ItemId, Quote = serviceItem.Quote, Name = serviceItem.Name, Unit = serviceItem.Unit, Price = serviceItem.Price, Quantity = 1 });
        var checkout = Checkout.Complete(state.Snapshot.BranchName, lines, stockItem.Price + (serviceItem == null ? 0m : serviceItem.Price), 0m, state);
        var checkoutSecond = Checkout.Complete(state.Snapshot.BranchName, lines, stockItem.Price + (serviceItem == null ? 0m : serviceItem.Price), 0m, state);
        string root = Path.Combine(Environment.GetEnvironmentVariable("QE_RUN_DIR") ?? Path.GetTempPath(), "native-cache");
        var cache = new RegisterStore(root);
        cache.Receipts(state).Save(checkout);
        cache.Receipts(state).Save(checkoutSecond);
        state.Api = "http://localhost:1/api";
        cache.Save(state);
        state = cache.Load();
        using (var till = new TillForm(cache.Receipts(state), cache, state)) {
            till.Opacity = 0; till.ShowInTaskbar = false; till.Show();
            Check(All(till).OfType<Label>().Any(l => l.Text.StartsWith("Working offline") && l.Text.Contains("2 sale")), "Both queued sales were not restored offline.");
            All(till).OfType<Button>().Single(b => b.Text == "Resume sync").PerformClick();
            Wait(() => All(till).OfType<Label>().Any(l => l.Text.StartsWith("Sync unavailable")), "Simulated outage was not observed.");
            var outageReceipts = cache.Receipts(state).Load();
            Check(cache.Load().AppliedSaleIds.Count == 0 && outageReceipts.Count == 2 &&
                outageReceipts.Any(receipt => receipt.SaleId == checkout.SaleId) &&
                outageReceipts.Any(receipt => receipt.SaleId == checkoutSecond.SaleId),
                "Offline failure lost or marked one of the queued sales.");

            state.Api = api; cache.Save(state);
            All(till).OfType<Button>().Single(b => b.Text == "Sync now").PerformClick();
            Wait(() => All(till).OfType<Button>().Single(b => b.Text == "Sync now").Enabled, "Lost-response request did not finish.");
            Check(cache.Load().AppliedSaleIds.Count == 0 &&
                !cache.Load().AppliedSaleIds.Contains(checkout.SaleId) &&
                !cache.Load().AppliedSaleIds.Contains(checkoutSecond.SaleId),
                "A partially uploaded sale was incorrectly marked applied after the dropped response.");

            All(till).OfType<Button>().Single(b => b.Text == "Sync now").PerformClick();
            Wait(() => cache.Load().AppliedSaleIds.Contains(checkout.SaleId) &&
                cache.Load().AppliedSaleIds.Contains(checkoutSecond.SaleId),
                "Both queued sales never uploaded after retry.");
            var stock = cache.Load().Snapshot.Items.First(p => p.Id == stockItem.ItemId).Stock;
            Check(stock == original - 2, "Retry did not produce exactly two stock deductions.");
            All(till).OfType<Button>().Single(b => b.Text == "Sync now").PerformClick();
            Wait(() => All(till).OfType<Button>().Single(b => b.Text == "Sync now").Enabled, "Duplicate sync did not finish.");
            Check(cache.Load().Snapshot.Items.First(p => p.Id == stockItem.ItemId).Stock == stock, "Retry deducted stock twice.");
            till.Close();
        }
        Console.WriteLine("PASS partial upload recovery, pending receipt retention, retry idempotency, and exactly two stock deductions");
    }
}
