using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Windows.Forms;

namespace SmbPos
{
    internal sealed class TillForm : Form
    {
        private static readonly Color Ink = Color.FromArgb(29, 39, 40);
        private static readonly Color Muted = Color.FromArgb(84, 100, 98);
        private static readonly Color Accent = Color.FromArgb(12, 99, 84);
        private static readonly Color Canvas = Color.FromArgb(240, 246, 244);
        private static readonly Color LineColor = Color.FromArgb(224, 233, 229);

        private Product[] products = Checkout.DemoProducts();
        private readonly List<Line> cart = new List<Line>();
        private ReceiptStore store;
        private List<Receipt> receipts;
        private readonly RegisterStore registerStore;
        private RegisterState register;
        private bool syncing;
        private bool registerChanging;
        private bool editingReturn;
        private readonly Timer syncTimer = new Timer { Interval = 30000 };
        private readonly TextBox search = new TextBox();
        private readonly ComboBox shops = new ComboBox();
        private readonly FlowLayoutPanel categories = Flow();
        private readonly FlowLayoutPanel tiles = Flow();
        private readonly FlowLayoutPanel cartRows = Flow();
        private readonly Label amount = TextLabel("", 27, FontStyle.Bold);
        private readonly Label cartTitle = TextLabel("", 16, FontStyle.Bold);
        private readonly Label status = TextLabel("Ready", 10);
        private readonly Button pay = ActionButton("Take payment", true);
        private readonly Button history = ActionButton("Receipts");
        private readonly Button setup = ActionButton("Connect register");
        private readonly Button offline = ActionButton("Work offline");
        private readonly Button connection = ActionButton("Change connection");
        private readonly ToolTip connectionDetails = new ToolTip();
        private readonly Button shift = ActionButton("Shift");
        private readonly Button stockIssue = ActionButton("Stock issue");
        private readonly Label mode = TextLabel("TRAINING REGISTER  /  LOCAL RECEIPTS", 9, FontStyle.Bold);
        private string category = "All items";

        public TillForm(ReceiptStore store, RegisterStore registerStore = null, RegisterState register = null)
        {
            this.registerStore = registerStore;
            this.store = store;
            receipts = store.Load();
            Text = "SMB POS for Windows";
            MinimumSize = new Size(1040, 640);
            Size = new Size(1290, 820);
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Canvas;
            ForeColor = Ink;
            Font = new Font("Segoe UI", 10);

            var shell = Stack(18);
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 70));
            shell.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 25));
            Controls.Add(shell);
            shell.Controls.Add(CreateHeader(), 0, 0);

            var body = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
            body.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            body.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 365));
            shell.Controls.Add(body, 0, 1);
            body.Controls.Add(CreateCatalog(), 0, 0);
            body.Controls.Add(CreateCart(), 1, 0);

            status.ForeColor = Muted;
            status.Dock = DockStyle.Fill;
            status.TextAlign = ContentAlignment.BottomLeft;
            shell.Controls.Add(status, 0, 2);
            shops.Items.AddRange(new object[] { "Textile", "Grocery", "Services" });
            shops.SelectedIndex = 0;
            shops.SelectedIndexChanged += ChangeShop;
            search.TextChanged += (sender, args) => RenderProducts();
            search.KeyDown += SearchKeyDown;
            history.Click += (sender, args) => OpenHistory(null);
            pay.Click += (sender, args) => TakePayment();
            setup.Click += (sender, args) => {
                if (this.register == null) Connect();
                else SyncRegister();
            };
            connection.Click += (sender, args) => Connect();
            shift.Click += (sender, args) => OpenShiftDialog();
            stockIssue.Click += (sender, args) => ReportStockIssue();
            offline.Click += (sender, args) => ToggleOffline();
            syncTimer.Tick += (sender, args) => SyncRegister();
            FormClosed += (sender, args) => { syncTimer.Dispose(); connectionDetails.Dispose(); };
            cartRows.Resize += (sender, args) => ResizeCartRows();
            if (register != null) UseRegister(register);
            else
            {
                RenderCategories();
                RenderProducts();
                RenderCart();
                shift.Visible = false;
                offline.Visible = false;
                connection.Visible = false;
                stockIssue.Visible = false;
                setup.Enabled = registerStore != null;
            }
            Shown += (sender, args) => { search.Focus(); SyncRegister(); };
        }

        private string Shop { get { return shops.SelectedItem.ToString(); } }
        private static string Key(Product product) { return product.ItemId ?? product.Sku; }
        private static string Key(Line line) { return line.ItemId ?? line.Sku; }

        private Control CreateHeader()
        {
            var header = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 8, Margin = Padding.Empty };
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 130));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 118));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 155));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 130));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 115));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 103));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 110));
            var brand = Stack(0);
            brand.Controls.Add(TextLabel("SMB Point of Sale", 22, FontStyle.Bold));
            mode.ForeColor = Muted;
            brand.Controls.Add(mode);
            header.Controls.Add(brand, 0, 0);
            shops.DropDownStyle = ComboBoxStyle.DropDownList;
            shops.AccessibleName = "Training business type";
            shops.Dock = DockStyle.Top;
            shops.Margin = new Padding(0, 13, 10, 0);
            header.Controls.Add(shops, 1, 0);
            history.Dock = DockStyle.Top;
            history.Margin = new Padding(0, 8, 0, 0);
            setup.Dock = offline.Dock = shift.Dock = connection.Dock = DockStyle.Top;
            setup.Margin = offline.Margin = shift.Margin = connection.Margin = new Padding(0, 8, 8, 0);
            header.Controls.Add(setup, 2, 0);
            header.Controls.Add(offline, 3, 0);
            header.Controls.Add(connection, 4, 0);
            header.Controls.Add(shift, 5, 0);
            header.Controls.Add(history, 6, 0);
            stockIssue.Dock = DockStyle.Top;
            stockIssue.Margin = new Padding(0, 8, 8, 0);
            header.Controls.Add(stockIssue, 7, 0);
            return header;
        }

        private Control CreateCatalog()
        {
            var catalog = Stack(0);
            catalog.Margin = new Padding(0, 0, 16, 0);
            catalog.RowStyles.Add(new RowStyle(SizeType.Absolute, 32));
            catalog.RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
            catalog.RowStyles.Add(new RowStyle(SizeType.Absolute, 51));
            catalog.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            catalog.Controls.Add(TextLabel("Catalog", 16, FontStyle.Bold));
            search.Font = new Font("Segoe UI", 13);
            search.AccessibleName = "Search products or scan a barcode";
            search.Dock = DockStyle.Top;
            search.Margin = new Padding(0, 2, 0, 0);
            catalog.Controls.Add(search);
            categories.WrapContents = false;
            categories.AutoScroll = true;
            catalog.Controls.Add(categories);
            tiles.AutoScroll = true;
            catalog.Controls.Add(tiles);
            return catalog;
        }

        private Control CreateCart()
        {
            var sale = Stack(14);
            sale.BackColor = Color.White;
            sale.RowStyles.Add(new RowStyle(SizeType.Absolute, 41));
            sale.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            sale.RowStyles.Add(new RowStyle(SizeType.Absolute, 22));
            sale.RowStyles.Add(new RowStyle(SizeType.Absolute, 57));
            sale.RowStyles.Add(new RowStyle(SizeType.Absolute, 54));
            sale.Controls.Add(cartTitle);
            cartRows.FlowDirection = FlowDirection.TopDown;
            cartRows.WrapContents = false;
            cartRows.AutoScroll = true;
            sale.Controls.Add(cartRows);
            sale.Controls.Add(TextLabel("Total", 10, FontStyle.Bold));
            sale.Controls.Add(amount);
            pay.Dock = DockStyle.Fill;
            pay.Margin = Padding.Empty;
            sale.Controls.Add(pay);
            return sale;
        }

        private void ChangeShop(object sender, EventArgs args)
        {
            if (registerChanging || register != null) return;
            if (cart.Count != 0 && MessageBox.Show(this, "Clear this cart and change the training business?",
                "Change business", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
            {
                shops.SelectedIndexChanged -= ChangeShop;
                shops.SelectedItem = products.First(product => product.Sku == cart[0].Sku).Shop;
                shops.SelectedIndexChanged += ChangeShop;
                return;
            }
            cart.Clear();
            category = "All items";
            search.Clear();
            RenderCategories();
            RenderProducts();
            RenderCart();
            search.Focus();
        }

        private void RenderCategories()
        {
            ClearControls(categories);
            foreach (string name in new[] { "All items" }.Concat(products.Where(p => p.Shop == Shop).Select(p => p.Category).Distinct()))
            {
                var button = ActionButton(name, name == category);
                button.Margin = new Padding(0, 2, 7, 6);
                button.Click += (sender, args) => {
                    category = name;
                    RenderCategories();
                    RenderProducts();
                };
                categories.Controls.Add(button);
            }
        }

        private void RenderProducts()
        {
            tiles.SuspendLayout();
            ClearControls(tiles);
            string term = search.Text.Trim();
            var results = products.Where(product => product.Shop == Shop &&
                (category == "All items" || product.Category == category || term.Length > 0) &&
                (product.Name.IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0 ||
                 (product.Sku ?? "").IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0)).ToList();

            foreach (var product in results)
            {
                decimal? remaining = Available(product) - cart.Where(line => Key(line) == Key(product)).Sum(line => line.Quantity);
                string stock = remaining.HasValue ? remaining.Value.ToString("0.###") + " " + product.Unit + " available" : "Service";
                var tile = ActionButton(product.Name + "\n" + Checkout.Money(product.Price) + " / " + product.Unit +
                    "\n" + stock);
                tile.AutoSize = false;
                tile.Size = new Size(183, 105);
                tile.Margin = new Padding(0, 0, 10, 10);
                tile.TextAlign = ContentAlignment.MiddleLeft;
                tile.AccessibleName = product.Name + ", " + Checkout.Money(product.Price);
                tile.Enabled = !remaining.HasValue || remaining.Value > 0 || (register != null && register.CanOverride);
                tile.Click += (sender, args) => Add(product);
                tiles.Controls.Add(tile);
            }
            if (results.Count == 0) tiles.Controls.Add(TextLabel("No items match your search.", 11));
            tiles.ResumeLayout();
        }

        private void SearchKeyDown(object sender, KeyEventArgs args)
        {
            if (args.KeyCode != Keys.Enter) return;
            args.SuppressKeyPress = true;
            var matches = products.Where(item => item.Shop == Shop && !string.IsNullOrWhiteSpace(item.Sku) &&
                item.Sku.Equals(search.Text.Trim(), StringComparison.OrdinalIgnoreCase)).Take(2).ToArray();
            if (matches.Length != 1)
            {
                status.Text = matches.Length == 0 ? "No item matches that barcode." :
                    "More than one item uses that barcode. Select the correct item in the catalog.";
                return;
            }
            Add(matches[0]);
            search.Clear();
            search.Focus();
        }

        private decimal? Available(Product product)
        {
            var pending = product.Stock - receipts.Where(receipt => register == null || !register.AppliedSaleIds.Contains(receipt.SaleId))
                .SelectMany(receipt => receipt.Lines).Where(line => Key(line) == Key(product)).Sum(line => line.Quantity);
            return pending + (register == null ? 0m : register.Returns
                .Where(entry => !entry.IsRequest && entry.Sellable && entry.ItemId == product.ItemId &&
                    !register.AppliedSaleIds.Contains(entry.SaleId)).Sum(entry => entry.QuantityMilli / 1000m));
        }

        private void Add(Product product)
        {
            decimal quantity = 1;
            if (product.Measured && !ReadQuantity(product, 1, out quantity)) return;
            var line = cart.FirstOrDefault(item => Key(item) == Key(product));
            decimal requested = quantity + (line == null ? 0 : line.Quantity);
            string reason;
            if (!CheckStock(product, requested, out reason)) return;
            if (line == null)
            {
                cart.Add(new Line { Sku = product.Sku, Name = product.Name, Unit = product.Unit,
                    Price = product.Price, Quantity = quantity, ItemId = product.ItemId, Quote = product.Quote, OverrideReason = reason });
            }
            else { line.Quantity = requested; line.OverrideReason = reason; }
            status.Text = "Added " + product.Name + ".";
            RenderCart();
            RenderProducts();
        }

        private bool CheckStock(Product product, decimal quantity, out string reason)
        {
            reason = null;
            decimal? available = Available(product);
            if (!available.HasValue || quantity <= available.Value) return true;
            if (register != null && register.CanOverride &&
                MessageBox.Show(this, "The register shows " + available.Value.ToString("0.###") + " " + product.Unit +
                    ". Is the requested stock physically available?", "Stock override", MessageBoxButtons.YesNo) == DialogResult.Yes)
            {
                string approver = register.OwnApproval ? register.Snapshot.OperatorName : register.Snapshot.SupervisorName;
                if (!RegisterSetupForm.Unlock(this, register, "Manager PIN for " + approver, !register.OwnApproval)) return false;
                return ReadText("Approve stock override", "Reason for " + product.Name, out reason);
            }
            MessageBox.Show(this, "Only " + available.Value.ToString("0.###") + " " + product.Unit + " available.",
                "Insufficient stock", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return false;
        }

        private void RenderCart()
        {
            cartRows.SuspendLayout();
            ClearControls(cartRows);
            cartTitle.Text = "Current sale";
            amount.Text = Checkout.Money(cart.Sum(line => line.Total));
            pay.Enabled = cart.Count > 0 && (register == null || !register.Revoked);
            pay.Text = register != null && register.OpenShift == null ? "Open shift and take payment" : "Take payment";
            if (cart.Count == 0) cartRows.Controls.Add(TextLabel("Scan or select an item to start.", 11));
            foreach (var line in cart)
            {
                var row = Stack(8);
                row.Dock = DockStyle.None;
                row.Height = 88;
                row.BackColor = Canvas;
                row.Margin = new Padding(0, 0, 3, 6);
                var name = TextLabel(line.Name, 10, FontStyle.Bold);
                name.Dock = DockStyle.Fill;
                row.Controls.Add(name);
                var controls = Flow();
                controls.WrapContents = false;
                var quantity = ActionButton(line.Quantity.ToString("0.###") + " " + line.Unit);
                quantity.AccessibleName = "Change quantity for " + line.Name;
                quantity.Click += (sender, args) => {
                    var product = products.FirstOrDefault(item => Key(item) == Key(line));
                    if (product == null) return;
                    decimal value;
                    string reason;
                    if (!ReadQuantity(product, line.Quantity, out value) || !CheckStock(product, value, out reason)) return;
                    line.Quantity = value;
                    line.OverrideReason = reason;
                    RenderCart();
                    RenderProducts();
                };
                controls.Controls.Add(quantity);
                var remove = ActionButton("Remove");
                remove.Click += (sender, args) => {
                    cart.Remove(line);
                    RenderCart();
                    RenderProducts();
                };
                controls.Controls.Add(remove);
                controls.Controls.Add(TextLabel(Checkout.Money(line.Total), 11, FontStyle.Bold));
                row.Controls.Add(controls);
                cartRows.Controls.Add(row);
            }
            ResizeCartRows();
            cartRows.ResumeLayout();
        }

        private void ResizeCartRows()
        {
            foreach (var row in cartRows.Controls.OfType<TableLayoutPanel>())
                row.Width = Math.Max(250, cartRows.ClientSize.Width - 22);
        }

        private void Connect()
        {
            if (cart.Count > 0)
            {
                MessageBox.Show(this, "Complete or clear the cart before changing the register connection.");
                return;
            }
            if (register != null)
            {
                if (syncing) return;
                if (register.OpenShift != null)
                {
                    MessageBox.Show(this, "Close the shift before changing the register connection.");
                    return;
                }
                if (receipts.Any(entry => !register.AppliedSaleIds.Contains(entry.SaleId)) ||
                    register.ClosedShifts.Any(entry => !entry.Synced) ||
                    register.Returns.Any(entry => entry.IsRequest && !entry.Synced) ||
                    register.StockReports.Any(entry => !entry.Synced))
                {
                    MessageBox.Show(this, "Resume sync and upload the queued records before changing the connection.");
                    return;
                }
                syncTimer.Stop();
            }
            try
            {
                var api = register == null || register.Api == "http://localhost:45437/api" ?
                    "http://localhost:4000/api" : register.Api;
                using (var dialog = new RegisterSetupForm(registerStore, api))
                {
                    if (dialog.ShowDialog(this) != DialogResult.OK) return;
                    UseRegister(dialog.Result);
                }
            }
            finally
            {
                if (register != null && !register.Revoked) syncTimer.Start();
            }
            SyncRegister();
        }

        private void UseRegister(RegisterState state)
        {
            register = state;
            store = registerStore.Receipts(register);
            receipts = store.Load();
            registerChanging = true;
            shops.Items.Clear();
            shops.Items.Add(register.Snapshot.BranchName);
            shops.SelectedIndex = 0;
            shops.Enabled = false;
            registerChanging = false;
            setup.Text = "Sync now";
            shift.Visible = true;
            offline.Visible = true;
            connection.Visible = true;
            connectionDetails.SetToolTip(connection, "Connected API: " + register.Api);
            stockIssue.Visible = true;
            category = "All items";
            RefreshSnapshot();
            if (register.SyncPaused) status.Text = "Working offline" + QueueSummary();
            syncTimer.Start();
        }

        private void RefreshSnapshot()
        {
            products = register.Snapshot.Products();
            if (Shop != register.Snapshot.BranchName)
            {
                shops.Items[0] = register.Snapshot.BranchName;
                shops.SelectedIndex = 0;
            }
            mode.Text = register.Snapshot.OrganizationName + "  /  " + register.Snapshot.BranchName + "  /  " +
                register.Snapshot.OperatorName + (register.OpenShift == null ? "  /  SHIFT CLOSED" : "  /  SHIFT OPEN");
            shift.Text = register.OpenShift == null ? "Open shift" : "Shift";
            setup.Enabled = !register.Revoked && !register.SyncPaused && !syncing;
            offline.Enabled = !register.Revoked && !syncing;
            offline.Text = register.SyncPaused ? "Resume sync" : "Work offline";
            RenderCategories();
            RenderProducts();
            RenderCart();
        }

        private void ToggleOffline()
        {
            if (register == null || register.Revoked || syncing) return;
            register.SyncPaused = !register.SyncPaused;
            if (!SaveShift()) register.SyncPaused = !register.SyncPaused;
            RefreshSnapshot();
            if (register.SyncPaused) status.Text = "Working offline" + QueueSummary();
            else SyncRegister();
        }

        private async void SyncRegister()
        {
            if (register == null || register.Revoked || register.SyncPaused || syncing || editingReturn || IsDisposed) return;
            syncing = true;
            setup.Enabled = offline.Enabled = false;
            try
            {
                var applied = new HashSet<string>(register.AppliedSaleIds);
                await RegisterApi.Request<object>(register.Api, "/pos/register/status", register.Token);
                if (IsDisposed) return;
                var pending = receipts.Where(receipt => !applied.Contains(receipt.SaleId)).OrderBy(receipt => receipt.Created).ToArray();
                var shifts = register.ClosedShifts.Where(entry => !entry.Synced).ToArray();
                var requests = register.Returns.Where(entry => entry.IsRequest && !entry.Synced).ToArray();
                var stockReports = register.StockReports.Where(entry => !entry.Synced).ToArray();
                if (pending.Length > 0)
                {
                    var previous = register.AttemptedSaleIds;
                    register.AttemptedSaleIds = previous.Union(pending.Select(entry => entry.SaleId)).ToList();
                    try { registerStore.Save(register); }
                    catch { register.AttemptedSaleIds = previous; throw; }
                }
                foreach (var receipt in pending)
                    await RegisterApi.Upload(register, receipt, register.Returns.Where(entry => entry.SaleId == receipt.SaleId).ToArray());
                foreach (var request in requests) await RegisterApi.UploadReturnRequest(register, request);
                foreach (var report in stockReports) await RegisterApi.UploadStockReport(register, report);
                foreach (var closedShift in shifts) await RegisterApi.UploadShift(register, closedShift);
                var snapshot = await RegisterApi.Snapshot(register);
                if (IsDisposed) return;
                SnapshotValidator.Validate(snapshot, register.Snapshot.RegisterId);
                var previousSnapshot = register.Snapshot;
                var previousIds = register.AppliedSaleIds;
                register.Snapshot = snapshot;
                applied.UnionWith(pending.Select(entry => entry.SaleId));
                register.AppliedSaleIds = applied.ToList();
                foreach (var entry in shifts) entry.Synced = true;
                foreach (var entry in requests) entry.Synced = true;
                foreach (var entry in stockReports) entry.Synced = true;
                try { registerStore.Save(register); }
                catch
                {
                    register.Snapshot = previousSnapshot;
                    register.AppliedSaleIds = previousIds;
                    foreach (var entry in shifts) entry.Synced = false;
                    foreach (var entry in requests) entry.Synced = false;
                    foreach (var entry in stockReports) entry.Synced = false;
                    throw;
                }
                RefreshSnapshot();
                status.Text = "Synced " + DateTime.Now.ToString("HH:mm") + " · " + new Uri(register.Api).Authority + QueueSummary();
            }
            catch (PosApiError error)
            {
                if (IsDisposed) return;
                if (error.Status == HttpStatusCode.Unauthorized)
                {
                    register.Revoked = true;
                    syncTimer.Stop();
                    try { registerStore.Save(register); }
                    catch (Exception saveError) { status.Text = saveError.Message; }
                    RenderCart();
                }
                status.Text = error.Message + QueueSummary();
            }
            catch (Exception)
            {
                if (!IsDisposed) status.Text = "Sync unavailable. This register is using its saved catalog" + QueueSummary();
            }
            finally
            {
                syncing = false;
                if (!IsDisposed)
                {
                    setup.Enabled = !register.Revoked && !register.SyncPaused;
                    offline.Enabled = !register.Revoked;
                }
            }
        }

        private string QueueSummary()
        {
            if (register == null) return "";
            int pending = receipts.Count(receipt => !register.AppliedSaleIds.Contains(receipt.SaleId));
            int shifts = register.ClosedShifts.Count(entry => !entry.Synced);
            int requests = register.Returns.Count(entry => entry.IsRequest && !entry.Synced);
            int reports = register.StockReports.Count(entry => !entry.Synced);
            return pending == 0 && shifts == 0 && requests == 0 && reports == 0 ? "." : " · " + pending + " sale(s), " +
                shifts + " shift(s), " + requests + " return request(s), " + reports + " stock report(s) waiting to sync.";
        }

        private void ReportStockIssue()
        {
            if (register == null || register.Revoked)
            {
                MessageBox.Show(this, "Connect an authorized register before reporting stock.");
                return;
            }
            var stocked = products.Where(product => product.ItemId != null && product.Stock.HasValue).ToArray();
            if (stocked.Length == 0)
            {
                MessageBox.Show(this, "No stocked items are available in the saved catalog.");
                return;
            }
            using (var dialog = Dialog("Report stock issue", 440, 285))
            {
                var layout = Stack(12);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel("Item", 10));
                var item = new ComboBox { Dock = DockStyle.Top, DropDownStyle = ComboBoxStyle.DropDownList };
                item.DisplayMember = "Name";
                item.DataSource = stocked;
                layout.Controls.Add(item);
                layout.Controls.Add(TextLabel("Observed quantity (optional)", 10));
                var observed = new TextBox { Dock = DockStyle.Top, Text = "" };
                layout.Controls.Add(observed);
                layout.Controls.Add(TextLabel("Reason", 10));
                var why = new TextBox { Dock = DockStyle.Top, MaxLength = 300 };
                layout.Controls.Add(why);
                var save = ActionButton("Save stock report", true);
                layout.Controls.Add(save);
                dialog.AcceptButton = save;
                save.Click += (sender, args) =>
                {
                    var selected = item.SelectedItem as Product;
                    decimal quantity;
                    long? quantityMilli = null;
                    if (selected == null || string.IsNullOrWhiteSpace(why.Text))
                    {
                        MessageBox.Show(dialog, "Select an item and enter a reason.");
                        return;
                    }
                    if (!string.IsNullOrWhiteSpace(observed.Text))
                    {
                        if (!ParsePayment(observed.Text, out quantity) || quantity < 0 || quantity > 1000000000m ||
                            (!selected.Measured && quantity != decimal.Truncate(quantity)))
                        {
                            MessageBox.Show(dialog, "Enter a valid observed quantity.");
                            return;
                        }
                        quantityMilli = decimal.ToInt64(quantity * 1000m);
                    }
                    var report = new TillStockReport { Id = Guid.NewGuid().ToString("D"), ItemId = selected.ItemId,
                        ObservedQuantityMilli = quantityMilli, Reason = why.Text.Trim(), Created = DateTimeOffset.Now.ToString("o") };
                    register.StockReports.Add(report);
                    if (!SaveShift()) { register.StockReports.Remove(report); return; }
                    status.Text = "Stock report saved on this register" + QueueSummary();
                    dialog.DialogResult = DialogResult.OK;
                    SyncRegister();
                };
                dialog.ShowDialog(this);
            }
        }

        private void OpenShiftDialog()
        {
            if (register.Revoked) { MessageBox.Show(this, "This register is no longer authorized."); return; }
            if (register.OpenShift == null)
            {
                TryOpenShift();
                return;
            }

            var active = register.OpenShift;
            var sales = receipts.Where(entry => entry.ShiftId == active.Id).ToArray();
            int refunds = register.Returns.Where(entry => entry.ShiftId == active.Id && !entry.IsRequest).Sum(entry => entry.CashMinor);
            var expected = active.OpeningMinor / 100m + active.CashAdjustmentsMinor / 100m + sales.Sum(entry => entry.Cash) - refunds / 100m;
            using (var dialog = Dialog("Current shift", 390, 205))
            {
                var layout = Stack(12);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel("Expected cash " + Checkout.Money(expected), 14, FontStyle.Bold));
                layout.Controls.Add(TextLabel("UPI recorded " + Checkout.Money(sales.Sum(entry => entry.Upi)), 10));
                var add = ActionButton("Record cash in / out");
                var close = ActionButton("Close shift", true);
                layout.Controls.Add(add);
                layout.Controls.Add(close);
                add.Click += (sender, args) => {
                    decimal value;
                    string why;
                    using (var direction = Dialog("Cash movement", 290, 110))
                    {
                        var options = Flow();
                        var cashIn = ActionButton("Cash in");
                        var cashOut = ActionButton("Cash out");
                        cashIn.DialogResult = DialogResult.Yes;
                        cashOut.DialogResult = DialogResult.No;
                        options.Controls.Add(cashIn);
                        options.Controls.Add(cashOut);
                        direction.Controls.Add(options);
                        var result = direction.ShowDialog(dialog);
                        if (result != DialogResult.Yes && result != DialogResult.No) return;
                        if (!ReadCash("Record movement", "Amount (₹)", true, out value, out why) || value == 0) return;
                        var entry = new CashMovement { AmountMinor = RegisterApi.ToMinor(value) * (result == DialogResult.Yes ? 1 : -1),
                            Reason = why, Created = DateTimeOffset.Now.ToString("o") };
                        active.Movements.Add(entry);
                        if (!SaveShift()) active.Movements.Remove(entry);
                        dialog.Close();
                    }
                };
                close.Click += (sender, args) => {
                    if (cart.Count != 0) { MessageBox.Show(this, "Finish or clear the cart before closing the shift."); return; }
                    decimal counted;
                    string reason;
                    if (!ReadCash("Close shift", "Counted cash (₹), expected " + Checkout.Money(expected), false,
                        out counted, out reason)) return;
                    if (counted != expected && !ReadText("Cash difference", "Reason for " + Checkout.Money(counted - expected) + " difference", out reason)) return;
                    active.Closed = DateTimeOffset.Now.ToString("o");
                    active.CountedMinor = RegisterApi.ToMinor(counted);
                    active.CashSalesMinor = RegisterApi.ToMinor(sales.Sum(entry => entry.Cash));
                    active.CashRefundsMinor = refunds;
                    active.UpiSalesMinor = RegisterApi.ToMinor(sales.Sum(entry => entry.Upi));
                    active.Reason = reason;
                    register.ClosedShifts.Add(active);
                    register.OpenShift = null;
                    if (!SaveShift())
                    {
                        register.ClosedShifts.Remove(active);
                        active.Closed = null;
                        register.OpenShift = active;
                        return;
                    }
                    status.Text = "Shift closed on this register" + QueueSummary();
                    RefreshSnapshot();
                    dialog.Close();
                    SyncRegister();
                };
                dialog.ShowDialog(this);
            }
        }

        private bool TryOpenShift()
        {
            decimal opening;
            string unused;
            if (!ReadCash("Open shift", "Enter the opening cash in the drawer (₹)", false, out opening, out unused))
                return false;
            if (register.Revoked)
            {
                MessageBox.Show(this, "This register is no longer authorized.");
                return false;
            }
            register.OpenShift = new PosShift {
                Id = Guid.NewGuid().ToString("D"), Opened = DateTimeOffset.Now.ToString("o"),
                OpeningMinor = RegisterApi.ToMinor(opening), Movements = new List<CashMovement>()
            };
            if (!SaveShift()) register.OpenShift = null;
            RefreshSnapshot();
            return register.OpenShift != null;
        }

        private bool SaveShift()
        {
            try { registerStore.Save(register); return true; }
            catch (Exception error) { MessageBox.Show(this, error.Message, "Could not save shift"); return false; }
        }

        private bool ReadCash(string title, string prompt, bool needsReason, out decimal value, out string reason)
        {
            value = 0;
            reason = null;
            using (var dialog = Dialog(title, 415, needsReason ? 225 : 153))
            {
                var layout = Stack(12);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel(prompt, 10));
                var input = new TextBox { Dock = DockStyle.Top, Text = "0.00" };
                layout.Controls.Add(input);
                var why = new TextBox { Dock = DockStyle.Top, MaxLength = 300 };
                if (needsReason) { layout.Controls.Add(TextLabel("Reason", 10)); layout.Controls.Add(why); }
                var confirm = ActionButton("Confirm", true);
                layout.Controls.Add(confirm);
                dialog.AcceptButton = confirm;
                confirm.Click += (sender, args) => {
                    decimal parsed;
                    if (!ParsePayment(input.Text, out parsed) || parsed > 21474836.47m ||
                        (needsReason && string.IsNullOrWhiteSpace(why.Text)))
                        MessageBox.Show(dialog, "Enter a valid amount and any required reason.");
                    else dialog.DialogResult = DialogResult.OK;
                };
                if (dialog.ShowDialog(this) != DialogResult.OK) return false;
                reason = needsReason ? why.Text.Trim() : null;
                return ParsePayment(input.Text, out value);
            }
        }

        private bool ReadText(string title, string prompt, out string value)
        {
            using (var dialog = Dialog(title, 400, 151))
            {
                var layout = Stack(12);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel(prompt, 10));
                var input = new TextBox { Dock = DockStyle.Top, MaxLength = 300 };
                layout.Controls.Add(input);
                var confirm = ActionButton("Confirm", true);
                layout.Controls.Add(confirm);
                dialog.AcceptButton = confirm;
                confirm.Click += (sender, args) => {
                    if (string.IsNullOrWhiteSpace(input.Text)) MessageBox.Show(dialog, "Enter a reason.");
                    else dialog.DialogResult = DialogResult.OK;
                };
                bool accepted = dialog.ShowDialog(this) == DialogResult.OK;
                value = input.Text.Trim();
                return accepted;
            }
        }

        private bool ReadQuantity(Product product, decimal initial, out decimal quantity)
        {
            using (var dialog = Dialog("Quantity · " + product.Name, 365, 153))
            {
                var panel = Stack(12);
                dialog.Controls.Add(panel);
                panel.Controls.Add(TextLabel("Enter quantity in " + product.Unit, 11, FontStyle.Bold));
                var input = new NumericUpDown {
                    DecimalPlaces = product.Measured ? 3 : 0,
                    Increment = product.Measured ? 0.001m : 1m,
                    Minimum = product.Measured ? 0.001m : 1m,
                    Maximum = 100000m, Value = initial, Dock = DockStyle.Top
                };
                panel.Controls.Add(input);
                var confirm = ActionButton("Confirm", true);
                confirm.DialogResult = DialogResult.OK;
                panel.Controls.Add(confirm);
                dialog.AcceptButton = confirm;
                bool accepted = dialog.ShowDialog(this) == DialogResult.OK;
                quantity = input.Value;
                return accepted;
            }
        }

        private void TakePayment()
        {
            var live = register != null;
            if (cart.Count == 0 || (live && register.Revoked)) return;
            if (live && register.OpenShift == null && !TryOpenShift()) return;
            decimal subtotal = cart.Sum(line => line.Total);
            using (var dialog = Dialog("Payment", 460, live ? 660 : 360))
            {
                var panel = Stack(13);
                panel.AutoScroll = true;
                dialog.Controls.Add(panel);
                var headline = TextLabel("Total due  " + Checkout.Money(subtotal), 16, FontStyle.Bold);
                panel.Controls.Add(headline);
                var customer = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top, AccessibleName = "Customer" };
                var discount = new NumericUpDown { Minimum = 0, Maximum = live ? register.Snapshot.Settings.DiscountLimit : 0,
                    Dock = DockStyle.Top, AccessibleName = "Discount percentage" };
                var discountReason = new TextBox { Dock = DockStyle.Top, MaxLength = 300, AccessibleName = "Discount reason" };
                if (live)
                {
                    panel.Controls.Add(TextLabel("Customer", 10));
                    customer.Items.Add("Walk-in");
                    customer.Items.AddRange(register.Snapshot.Customers);
                    customer.SelectedIndex = 0;
                    panel.Controls.Add(customer);
                    if (discount.Maximum > 0)
                    {
                        panel.Controls.Add(TextLabel("Discount (%) · max " + discount.Maximum + "%", 10));
                        panel.Controls.Add(discount);
                        panel.Controls.Add(TextLabel("Discount reason", 10));
                        panel.Controls.Add(discountReason);
                    }
                }
                panel.Controls.Add(TextLabel("Payment method", 10));
                var method = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top,
                    AccessibleName = "Payment method" };
                method.Items.AddRange(new object[] { "Cash", "UPI", "Split (cash and UPI)" });
                panel.Controls.Add(method);
                panel.Controls.Add(TextLabel("Cash applied (₹)", 10));
                var cash = new TextBox { Dock = DockStyle.Top, AccessibleName = "Cash applied" };
                panel.Controls.Add(cash);
                var tendered = new TextBox { Dock = DockStyle.Top, AccessibleName = "Cash received" };
                var change = TextLabel("", 10);
                if (live)
                {
                    panel.Controls.Add(TextLabel("Cash received (optional · for change)", 10));
                    panel.Controls.Add(tendered);
                    panel.Controls.Add(change);
                }
                panel.Controls.Add(TextLabel("UPI applied (₹)", 10));
                var upi = new TextBox { Dock = DockStyle.Top, AccessibleName = "UPI applied" };
                panel.Controls.Add(upi);
                Button qr = null;
                if (live && !string.IsNullOrWhiteSpace(register.Snapshot.Settings.UpiId))
                {
                    panel.Controls.Add(TextLabel("Merchant UPI  " + register.Snapshot.Settings.UpiId, 10));
                    qr = ActionButton("Show UPI QR");
                    qr.Click += (sender, args) => {
                        decimal amount;
                        if (!ParsePayment(upi.Text, out amount) || amount <= 0)
                            MessageBox.Show(dialog, "Enter the UPI amount to collect.");
                        else ShowUpiQr(dialog, amount);
                    };
                    panel.Controls.Add(qr);
                }
                var verified = new CheckBox { Text = live ? "I verified this UPI payment separately" : "Simulate confirmed UPI", AutoSize = true };
                panel.Controls.Add(verified);
                var balance = TextLabel("Remaining  ₹0.00", 10, FontStyle.Bold);
                panel.Controls.Add(balance);
                var complete = ActionButton(live ? "Complete sale" : "Complete training sale", true);
                panel.Controls.Add(complete);
                dialog.AcceptButton = complete;
                Func<decimal> total = () => subtotal - Math.Round(subtotal * discount.Value / 100, 2, MidpointRounding.AwayFromZero);
                EventHandler update = (sender, args) => {
                    decimal cashValue, upiValue, received;
                    bool validCash = ParsePayment(cash.Text, out cashValue);
                    bool validUpi = ParsePayment(upi.Text, out upiValue);
                    bool hasUpi = validUpi && upiValue > 0;
                    bool validReceived = ParsePayment(tendered.Text, out received) && received >= cashValue;
                    bool validTender = string.IsNullOrWhiteSpace(tendered.Text) || validReceived;
                    decimal remaining = total() - cashValue - upiValue;
                    bool canLeaveBalance = live && customer.SelectedItem is PosCustomer && register.Snapshot.Settings.PartialPayments;
                    bool validDiscount = discount.Value == 0 || !string.IsNullOrWhiteSpace(discountReason.Text);
                    verified.Enabled = hasUpi;
                    if (qr != null) qr.Enabled = hasUpi && !string.IsNullOrWhiteSpace(register.Snapshot.UpiQr);
                    bool hasChange = validCash && validReceived;
                    change.Text = hasChange ? "Change due  " + Checkout.Money(received - cashValue) :
                        validTender ? "" : "Cash received must cover the cash applied.";
                    balance.ForeColor = validCash && validUpi && remaining >= 0 ? Ink : Color.Maroon;
                    if (!validCash || !validUpi) balance.Text = "Enter valid payment amounts.";
                    else if (remaining < 0) balance.Text = "Overpaid by " + Checkout.Money(-remaining) + ". Reduce the amount applied.";
                    else if (remaining > 0) balance.Text = (canLeaveBalance ? "Balance to invoice  " : "Remaining  ") + Checkout.Money(remaining);
                    else if (hasUpi && !verified.Checked) balance.Text = "Confirm that the UPI payment was received.";
                    else if (!validDiscount) balance.Text = "Enter a reason for the discount.";
                    else balance.Text = "Fully paid  " + Checkout.Money(total());
                    complete.Enabled = validCash && validUpi && validTender && validDiscount && remaining >= 0 &&
                        (remaining == 0 || canLeaveBalance) && (!hasUpi || verified.Checked);
                };
                Action syncMethodFields = () => {
                    bool cashOnly = method.SelectedIndex == 0;
                    bool upiOnly = method.SelectedIndex == 1;
                    string full = total().ToString("0.00", CultureInfo.InvariantCulture);
                    cash.ReadOnly = upiOnly;
                    upi.ReadOnly = cashOnly;
                    tendered.Enabled = !upiOnly;
                    tendered.Clear();
                    verified.Checked = false;
                    cash.Text = cashOnly ? full : "0.00";
                    upi.Text = upiOnly ? full : "0.00";
                };
                method.SelectedIndexChanged += (sender, args) => { syncMethodFields(); update(sender, args); };
                // SelectionChangeCommitted covers native combo-box selection and makes sure
                // the two amount fields are normalized even when a themed control does not
                // raise SelectedIndexChanged until the dropdown closes.
                method.SelectionChangeCommitted += (sender, args) => { syncMethodFields(); update(sender, args); };
                method.DropDownClosed += (sender, args) => { syncMethodFields(); update(sender, args); };
                discount.ValueChanged += (sender, args) => {
                    headline.Text = "Total due  " + Checkout.Money(total());
                    string full = total().ToString("0.00", CultureInfo.InvariantCulture);
                    if (method.SelectedIndex == 0) cash.Text = full;
                    if (method.SelectedIndex == 1) upi.Text = full;
                    update(sender, args);
                };
                cash.TextChanged += update;
                upi.TextChanged += (sender, args) => {
                    verified.Checked = false;
                    update(sender, args);
                };
                tendered.TextChanged += update;
                verified.CheckedChanged += update;
                customer.SelectedIndexChanged += update;
                discountReason.TextChanged += update;
                method.SelectedIndex = 0;
                Receipt saved = null;
                complete.Click += (sender, args) => {
                    try
                    {
                        decimal cashPaid, upiPaid;
                        if (!ParsePayment(cash.Text, out cashPaid) || !ParsePayment(upi.Text, out upiPaid))
                            throw new InvalidOperationException("Enter valid payment amounts with up to two decimal places.");
                        if (upiPaid > 0 && !verified.Checked)
                            throw new InvalidOperationException("Verify the UPI payment first.");
                        if (!string.IsNullOrWhiteSpace(tendered.Text))
                        {
                            decimal cashReceived;
                            if (!ParsePayment(tendered.Text, out cashReceived) || cashReceived < cashPaid)
                                throw new InvalidOperationException("The cash received must cover the amount applied.");
                        }
                        if (live)
                        {
                            foreach (var line in cart)
                            {
                                var product = products.FirstOrDefault(item => Key(item) == Key(line));
                                if (product == null) throw new InvalidOperationException("An item is no longer in the catalog. Remove it to continue.");
                                if (Available(product) < line.Quantity && string.IsNullOrWhiteSpace(line.OverrideReason))
                                    throw new InvalidOperationException("Stock changed. Review the quantity for " + line.Name + ".");
                            }
                            if (subtotal > 21474836.47m)
                                throw new InvalidOperationException("The sale total is too large.");
                        }
                        var receipt = Checkout.Complete(Shop, cart, cashPaid, upiPaid, register,
                            customer.SelectedItem as PosCustomer, (int)discount.Value, discountReason.Text.Trim());
                        store.Save(receipt);
                        saved = receipt;
                        dialog.DialogResult = DialogResult.OK;
                    }
                    catch (Exception error)
                    {
                        MessageBox.Show(dialog, error.Message, "Sale could not be saved", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                };
                if (dialog.ShowDialog(this) != DialogResult.OK || saved == null) return;
                receipts.Insert(0, saved);
                cart.Clear();
                RenderCart();
                RenderProducts();
                status.Text = live ? "Sale saved on this register" + QueueSummary() : "Training sale saved on this Windows account.";
                if (live) SyncRegister();
                if (!IsDisposed && !Disposing)
                {
                    try { OpenHistory(saved); }
                    catch (Exception error) { status.Text = "Sale saved, but the receipt window could not open: " + error.Message; }
                }
                search.Focus();
            }
        }

        private void ShowUpiQr(Form owner, decimal amount)
        {
            var data = register.Snapshot.UpiQr;
            const string prefix = "data:image/png;base64,";
            if (data == null || !data.StartsWith(prefix, StringComparison.Ordinal)) return;
            using (var stream = new MemoryStream(Convert.FromBase64String(data.Substring(prefix.Length))))
            using (var image = Image.FromStream(stream))
            using (var dialog = Dialog("Collect UPI", 335, 370))
            {
                var layout = Stack(14);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel("Collect " + Checkout.Money(amount) + " by UPI", 14, FontStyle.Bold));
                layout.Controls.Add(new PictureBox { Image = image, Width = 280, Height = 280 });
                layout.Controls.Add(TextLabel(register.Snapshot.Settings.UpiId, 10));
                dialog.ShowDialog(owner);
            }
        }

        private static bool ParsePayment(string text, out decimal value)
        {
            return decimal.TryParse(text, NumberStyles.AllowDecimalPoint | NumberStyles.AllowLeadingWhite |
                NumberStyles.AllowTrailingWhite, CultureInfo.InvariantCulture, out value) &&
                value >= 0 && Math.Round(value, 2) == value && value <= 1000000000m;
        }

        private void RecordReturnRequest(string number)
        {
            using (var dialog = Dialog("Save return request", 455, 215))
            {
                var layout = Stack(12);
                dialog.Controls.Add(layout);
                layout.Controls.Add(TextLabel("Receipt number (if available)", 10));
                var receipt = new TextBox { Dock = DockStyle.Top, MaxLength = 100, Text = number ?? "" };
                layout.Controls.Add(receipt);
                layout.Controls.Add(TextLabel("Items, quantities and reason", 10));
                var reason = new TextBox { Dock = DockStyle.Top, MaxLength = 300 };
                layout.Controls.Add(reason);
                var save = ActionButton("Save for review", true);
                layout.Controls.Add(save);
                dialog.AcceptButton = save;
                save.Click += (sender, args) => {
                    if (string.IsNullOrWhiteSpace(reason.Text))
                    {
                        MessageBox.Show(dialog, "Describe what the customer wants to return.");
                        return;
                    }
                    var request = new TillReturn { Id = Guid.NewGuid().ToString("D"), ReceiptNumber = receipt.Text.Trim(),
                        Reason = reason.Text.Trim(), Created = DateTimeOffset.Now.ToString("o") };
                    register.Returns.Add(request);
                    if (SaveShift()) dialog.DialogResult = DialogResult.OK;
                    else register.Returns.Remove(request);
                };
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    status.Text = "Return request saved. No refund issued" + QueueSummary();
                    SyncRegister();
                }
            }
        }

        private void ReturnItem(Receipt source)
        {
            if (source.SaleId == null || source.SourceReceipt != null) return;
            if (register.OpenShift == null || register.Revoked || syncing || source.Upi > 0 ||
                source.Due != 0 || register.AttemptedSaleIds.Contains(source.SaleId))
            {
                RecordReturnRequest(source.Number);
                return;
            }
            editingReturn = true;
            try
            {
                var prior = register.Returns.Where(entry => entry.SaleId == source.SaleId).ToArray();
                var remaining = source.Lines.Where(line => line.Quantity * 1000m >
                    prior.Where(entry => entry.ItemId == line.ItemId).Sum(entry => entry.QuantityMilli)).ToArray();
                if (remaining.Length == 0)
                {
                    MessageBox.Show(this, "All items on this receipt have already been returned.");
                    return;
                }
                using (var dialog = Dialog("Cash return · " + source.Shop, 460, 290))
                {
                    var layout = Stack(12);
                    dialog.Controls.Add(layout);
                    layout.Controls.Add(TextLabel("Item to return", 10));
                    var items = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top };
                    items.Items.AddRange(remaining.Select(line => line.Name).Cast<object>().ToArray());
                    layout.Controls.Add(items);
                    layout.Controls.Add(TextLabel("Quantity", 10));
                    var quantity = new NumericUpDown { Dock = DockStyle.Top, DecimalPlaces = 3, Minimum = 0.001m };
                    layout.Controls.Add(quantity);
                    var sellable = new CheckBox { AutoSize = true, Text = "Return to sellable stock", Checked = true };
                    layout.Controls.Add(sellable);
                    layout.Controls.Add(TextLabel("Return reason", 10));
                    var reason = new TextBox { Dock = DockStyle.Top, MaxLength = 300 };
                    layout.Controls.Add(reason);
                    var amountLabel = TextLabel("", 11, FontStyle.Bold);
                    layout.Controls.Add(amountLabel);
                    var confirm = ActionButton("Record cash refund", true);
                    layout.Controls.Add(confirm);
                    dialog.AcceptButton = confirm;
                    Func<int> amount = () => {
                        var line = remaining[items.SelectedIndex];
                        var before = source.Lines.TakeWhile(value => value != line).Sum(value => value.Total);
                        var previousQty = prior.Where(entry => entry.ItemId == line.ItemId).Sum(entry => entry.QuantityMilli) / 1000m;
                        var net = line.Total - Math.Round((before + line.Total) * source.DiscountPercent / 100, 2, MidpointRounding.AwayFromZero)
                            + Math.Round(before * source.DiscountPercent / 100, 2, MidpointRounding.AwayFromZero);
                        return RegisterApi.ToMinor(Math.Round(net * (previousQty + quantity.Value) / line.Quantity, 2, MidpointRounding.AwayFromZero) -
                            Math.Round(net * previousQty / line.Quantity, 2, MidpointRounding.AwayFromZero));
                    };
                    items.SelectedIndexChanged += (sender, args) => {
                        var line = remaining[items.SelectedIndex];
                        var product = products.FirstOrDefault(entry => entry.ItemId == line.ItemId);
                        quantity.DecimalPlaces = product != null && product.Measured ? 3 : 0;
                        quantity.Minimum = quantity.DecimalPlaces == 3 ? 0.001m : 1;
                        quantity.Maximum = line.Quantity - prior.Where(entry => entry.ItemId == line.ItemId).Sum(entry => entry.QuantityMilli) / 1000m;
                        quantity.Value = Math.Min(1m, quantity.Maximum);
                        sellable.Enabled = product != null && product.Stock.HasValue;
                        sellable.Checked = sellable.Enabled;
                        amountLabel.Text = "Cash to refund  " + Checkout.Money(amount() / 100m);
                    };
                    quantity.ValueChanged += (sender, args) => amountLabel.Text = "Cash to refund  " + Checkout.Money(amount() / 100m);
                    items.SelectedIndex = 0;
                    confirm.Click += (sender, args) => {
                        if (string.IsNullOrWhiteSpace(reason.Text))
                        {
                            MessageBox.Show(dialog, "Enter a return reason.");
                            return;
                        }
                        var entry = new TillReturn { Id = Guid.NewGuid().ToString("D"), SaleId = source.SaleId,
                            ReceiptNumber = source.Number, ItemId = remaining[items.SelectedIndex].ItemId,
                            QuantityMilli = decimal.ToInt64(quantity.Value * 1000m), Sellable = sellable.Checked,
                            CashMinor = amount(), Reason = reason.Text.Trim(), Created = DateTimeOffset.Now.ToString("o"),
                            ShiftId = register.OpenShift.Id };
                        register.Returns.Add(entry);
                        if (SaveShift()) dialog.DialogResult = DialogResult.OK;
                        else register.Returns.Remove(entry);
                    };
                    if (dialog.ShowDialog(this) == DialogResult.OK)
                    {
                        RenderProducts();
                        status.Text = "Cash refund saved on this register" + QueueSummary();
                    }
                }
            }
            finally
            {
                editingReturn = false;
                SyncRegister();
            }
        }

        private Receipt ReturnReceipt(TillReturn entry)
        {
            var source = receipts.FirstOrDefault(receipt => receipt.SaleId == entry.SaleId);
            var line = source == null ? null : source.Lines.FirstOrDefault(value => value.ItemId == entry.ItemId);
            if (line == null) return null;
            decimal quantity = entry.QuantityMilli / 1000m;
            return new Receipt { Number = "RET-" + entry.Id.ToUpperInvariant(), SaleId = entry.Id,
                Shop = source.Shop, SourceReceipt = source.Number, Created = DateTimeOffset.Parse(entry.Created),
                CustomerName = source.CustomerName, OperatorName = source.OperatorName, Cash = -entry.CashMinor / 100m,
                Lines = new List<Line> { new Line { Name = line.Name, Unit = line.Unit, Quantity = -quantity,
                    Price = entry.CashMinor / 100m / quantity } } };
        }

        private void OpenHistory(Receipt selected)
        {
            using (var dialog = Dialog(register == null ? "Training receipts" : "Register receipts", 550, 480))
            {
                var panel = Stack(12);
                panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
                panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
                panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 52));
                dialog.Controls.Add(panel);
                var list = new ComboBox { Dock = DockStyle.Top, DropDownStyle = ComboBoxStyle.DropDownList };
                var entries = (register == null ? receipts.AsEnumerable() : receipts.Concat(register.Returns
                    .Where(entry => !entry.IsRequest).Select(ReturnReceipt).Where(entry => entry != null)))
                    .OrderByDescending(entry => entry.Created).ToList();
                foreach (var receipt in entries)
                    list.Items.Add(receipt.Created.ToString("dd MMM HH:mm") + "  ·  " + receipt.Shop +
                        "  ·  " + Checkout.Money(receipt.Total) + "  ·  " + receipt.Number.Substring(receipt.Number.Length - 6));
                panel.Controls.Add(list);
                var preview = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical,
                    Dock = DockStyle.Fill, BackColor = Color.White };
                panel.Controls.Add(preview);
                var buttons = Flow();
                var a4 = ActionButton("Print A4");
                var thermal = ActionButton("Print 80 mm");
                buttons.Controls.Add(a4);
                buttons.Controls.Add(thermal);
                panel.Controls.Add(buttons);
                var itemReturn = ActionButton("Return item");
                var request = ActionButton("Save return request");
                if (register != null)
                {
                    buttons.Controls.Add(itemReturn);
                    buttons.Controls.Add(request);
                }
                a4.Enabled = thermal.Enabled = entries.Count > 0;
                itemReturn.Enabled = entries.Count > 0;
                list.SelectedIndexChanged += (sender, args) => {
                    if (list.SelectedIndex < 0) return;
                    var receipt = entries[list.SelectedIndex];
                    itemReturn.Enabled = receipt.SourceReceipt == null;
                    preview.Lines = new[] { receipt.SaleId == null ? "SMB POS · TRAINING RECEIPT" : "SMB POS · " + receipt.Shop,
                        receipt.Number, receipt.Created.ToString("f"), receipt.CustomerName ?? "Walk-in",
                        receipt.OperatorName ?? "", receipt.SourceReceipt == null ? "" : "Original sale " + receipt.SourceReceipt, "" }
                        .Concat(receipt.Lines.Select(line => line.Name + "  ·  " + line.Quantity.ToString("0.###") +
                            " " + line.Unit + "  ·  " + Checkout.Money(line.Total)))
                        .Concat(new[] { "", "Subtotal  " + Checkout.Money(receipt.Subtotal), "Discount  " + Checkout.Money(receipt.Discount),
                            "Total  " + Checkout.Money(receipt.Total), "Cash  " + Checkout.Money(receipt.Cash),
                            "UPI   " + Checkout.Money(receipt.Upi), "Balance due  " + Checkout.Money(receipt.Due) }).ToArray();
                };
                if (entries.Count > 0) list.SelectedIndex = selected == null ? 0 : entries.IndexOf(selected);
                else preview.Text = "No sales have been completed on this register.";
                a4.Click += (sender, args) => PrintFromHistory(dialog, entries[list.SelectedIndex], false);
                thermal.Click += (sender, args) => PrintFromHistory(dialog, entries[list.SelectedIndex], true);
                itemReturn.Click += (sender, args) => {
                    var source = entries[list.SelectedIndex];
                    dialog.Close();
                    ReturnItem(source);
                };
                request.Click += (sender, args) => {
                    dialog.Close();
                    RecordReturnRequest(null);
                };
                dialog.ShowDialog(this);
            }
        }

        private static void PrintFromHistory(Form owner, Receipt receipt, bool thermal)
        {
            try { ReceiptPrinting.Print(owner, receipt, thermal); }
            catch (Exception error) { MessageBox.Show(owner, error.Message, "Could not print receipt"); }
        }

        private static TableLayoutPanel Stack(int padding)
        {
            return new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(padding), Margin = Padding.Empty };
        }

        private static FlowLayoutPanel Flow()
        {
            return new FlowLayoutPanel { Dock = DockStyle.Fill, Margin = Padding.Empty };
        }

        private static Label TextLabel(string text, float size, FontStyle style = FontStyle.Regular)
        {
            return new Label { Text = text, Font = new Font("Segoe UI", size, style),
                AutoSize = true, ForeColor = Ink, Margin = Padding.Empty };
        }

        private static Button ActionButton(string text, bool primary = false)
        {
            var button = new Button {
                Text = text, AutoSize = true, MinimumSize = new Size(0, 35),
                Padding = new Padding(7, 2, 7, 2), FlatStyle = FlatStyle.Flat,
                BackColor = primary ? Accent : Color.White, ForeColor = primary ? Color.White : Ink,
                UseVisualStyleBackColor = false, Cursor = Cursors.Hand
            };
            button.FlatAppearance.BorderColor = primary ? Accent : LineColor;
            return button;
        }

        private static Form Dialog(string title, int width, int height)
        {
            return new Form { Text = title, ClientSize = new Size(width, height), StartPosition = FormStartPosition.CenterParent,
                MaximizeBox = false, MinimizeBox = false, FormBorderStyle = FormBorderStyle.FixedDialog,
                BackColor = Color.White, Font = new Font("Segoe UI", 10), AutoScaleMode = AutoScaleMode.Dpi };
        }

        private static void ClearControls(Control container)
        {
            while (container.Controls.Count > 0) container.Controls[0].Dispose();
        }
    }
}
