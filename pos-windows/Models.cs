using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Text;
using System.Web.Script.Serialization;

namespace SmbPos
{
    public sealed class Product
    {
        public string Sku { get; set; }
        public string Name { get; set; }
        public string Shop { get; set; }
        public string Category { get; set; }
        public string Unit { get; set; }
        public decimal Price { get; set; }
        public decimal? Stock { get; set; }
        public bool Measured { get; set; }
        public string ItemId { get; set; }
        public string Quote { get; set; }
    }

    public sealed class Line
    {
        public string Sku { get; set; }
        public string Name { get; set; }
        public string Unit { get; set; }
        public decimal Price { get; set; }
        public decimal Quantity { get; set; }
        public string ItemId { get; set; }
        public string Quote { get; set; }
        public string OverrideReason { get; set; }
        public decimal Total { get { return Math.Round(Price * Quantity, 2, MidpointRounding.AwayFromZero); } }
    }

    public sealed class Receipt
    {
        public string Number { get; set; }
        public DateTimeOffset Created { get; set; }
        public string CreatedIso { get; set; }
        public string Shop { get; set; }
        public List<Line> Lines { get; set; }
        public decimal Cash { get; set; }
        public decimal Upi { get; set; }
        public decimal Subtotal { get { return Lines.Sum(line => line.Total); } }
        public decimal Total { get { return Subtotal - Discount; } }
        public decimal Discount { get { return Math.Round(Subtotal * DiscountPercent / 100, 2, MidpointRounding.AwayFromZero); } }
        public int DiscountPercent { get; set; }
        public string DiscountReason { get; set; }
        public string CustomerId { get; set; }
        public string CustomerName { get; set; }
        public string SaleId { get; set; }
        public string ShiftId { get; set; }
        public string Policy { get; set; }
        public string OperatorName { get; set; }
        public string SourceReceipt { get; set; }
        public decimal Due { get { return Total - Cash - Upi; } }
    }

    internal sealed class ReceiptStore
    {
        private readonly string directory;
        private readonly Func<string, Stream> openWrite;
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();

        public ReceiptStore(string directory) : this(directory, path => new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
        }

        // The injectable writer makes full-volume/permission failures
        // deterministic in the portable self-test without changing live I/O.
        internal ReceiptStore(string directory, Func<string, Stream> openWrite)
        {
            this.directory = directory;
            this.openWrite = openWrite;
            Directory.CreateDirectory(directory);
        }

        public List<Receipt> Load()
        {
            var receipts = new List<Receipt>();
            foreach (var path in Directory.EnumerateFiles(directory, "*.json"))
            {
                try
                {
                    var receipt = serializer.Deserialize<Receipt>(File.ReadAllText(path));
                    if (receipt == null || string.IsNullOrWhiteSpace(receipt.Number) || receipt.Lines == null)
                        throw new InvalidDataException("The receipt payload is incomplete.");
                    DateTimeOffset created;
                    if (DateTimeOffset.TryParse(receipt.CreatedIso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out created))
                        receipt.Created = created;
                    receipts.Add(receipt);
                }
                catch (ArgumentException) { QuarantineCorruptReceipt(path); }
                catch (FormatException) { QuarantineCorruptReceipt(path); }
                catch (InvalidDataException) { QuarantineCorruptReceipt(path); }
                catch (InvalidOperationException) { QuarantineCorruptReceipt(path); }
                catch (SerializationException) { QuarantineCorruptReceipt(path); }
                catch (Exception) { QuarantineCorruptReceipt(path); }
            }
            return receipts.OrderByDescending(receipt => receipt.Created).ToList();
        }

        private static void QuarantineCorruptReceipt(string path)
        {
            try { File.Move(path, path + ".corrupt-" + Guid.NewGuid().ToString("N")); }
            catch { /* Keep valid receipts usable even if the directory is read-only. */ }
        }

        public void Save(Receipt receipt)
        {
            string path = Path.Combine(directory, receipt.Number + ".json");
            string temporaryPath = path + ".tmp";
            try
            {
                byte[] data = new UTF8Encoding(false).GetBytes(serializer.Serialize(receipt));
                using (var file = openWrite(temporaryPath))
                {
                    file.Write(data, 0, data.Length);
                    file.Flush();
                }
                File.Move(temporaryPath, path);
            }
            finally
            {
                if (File.Exists(temporaryPath)) File.Delete(temporaryPath);
            }
        }
    }

    internal static class Checkout
    {
        public static Receipt Complete(string shop, IEnumerable<Line> cart, decimal cash, decimal upi,
            RegisterState register = null, PosCustomer customer = null, int discountPercent = 0, string discountReason = null)
        {
            var lines = cart.Select(line => new Line {
                Sku = line.Sku, Name = line.Name, Unit = line.Unit, Price = line.Price, Quantity = line.Quantity,
                ItemId = line.ItemId, Quote = line.Quote, OverrideReason = line.OverrideReason
            }).ToList();
            if (lines.Count == 0 || lines.Any(line => line.Quantity <= 0 || line.Price < 0))
                throw new InvalidOperationException("Add an item with a valid quantity.");
            var now = DateTimeOffset.Now;
            string id = Guid.NewGuid().ToString("D");
            if (discountPercent < 0 || discountPercent > (register == null ? 0 : register.Snapshot.Settings.DiscountLimit) ||
                (discountPercent > 0 && string.IsNullOrWhiteSpace(discountReason)))
                throw new InvalidOperationException("Enter an allowed discount and a reason.");
            if (register != null && (register.Revoked || register.OpenShift == null))
                throw new InvalidOperationException("An authorized register and an open shift are required.");
            var result = new Receipt {
                Number = (register == null ? "DEMO-" : "POS-") + id.ToUpperInvariant(),
                Created = now, CreatedIso = now.ToString("o"), Shop = shop, Lines = lines, Cash = cash, Upi = upi,
                SaleId = register == null ? null : id,
                ShiftId = register == null ? null : register.OpenShift.Id,
                Policy = register == null ? null : register.Snapshot.Policy,
                OperatorName = register == null ? null : register.Snapshot.OperatorName,
                CustomerId = customer == null ? null : customer.Id,
                CustomerName = customer == null ? null : customer.Name,
                DiscountPercent = discountPercent, DiscountReason = discountReason
            };
            bool canLeaveBalance = register != null && customer != null && register.Snapshot.Settings.PartialPayments;
            if (cash < 0 || upi < 0)
                throw new InvalidOperationException("Payment amounts must be zero or greater.");
            if (result.Due < 0)
                throw new InvalidOperationException("Overpaid by " + Money(-result.Due) + ". Reduce the amount applied.");
            if (result.Due > 0 && !canLeaveBalance)
                throw new InvalidOperationException("There is still " + Money(result.Due) + " to collect.");
            return result;
        }

        public static string Money(decimal value)
        {
            return "\u20B9" + value.ToString("N2", CultureInfo.GetCultureInfo("en-IN"));
        }

        public static Product[] DemoProducts()
        {
            return new[] {
                Item("TX101", "Cotton shirt · Blue / M", "Textile", "Shirts", "piece", 799m, 12m),
                Item("TX102", "Cotton shirt · Blue / L", "Textile", "Shirts", "piece", 849m, 8m),
                Item("TX103", "Linen shirt · Sand / M", "Textile", "Shirts", "piece", 1099m, 9m),
                Item("TX104", "Straight jeans · Indigo / 32", "Textile", "Denim", "piece", 1499m, 10m),
                Item("TX105", "Straight jeans · Indigo / 34", "Textile", "Denim", "piece", 1499m, 6m),
                Item("TX106", "Printed cotton fabric", "Textile", "Fabric", "metre", 220m, 40m, true),
                Item("TX107", "Linen blend", "Textile", "Fabric", "metre", 295m, 26m, true),
                Item("TX108", "Canvas belt", "Textile", "Accessories", "piece", 349m, 15m),
                Item("TX109", "Tailoring alteration", "Textile", "Services", "job", 150m, null),
                Item("GR101", "Basmati rice", "Grocery", "Grains", "kg", 120m, 50m, true),
                Item("GR102", "Whole green moong", "Grocery", "Grains", "kg", 145m, 22m, true),
                Item("GR103", "Biscuit pack", "Grocery", "Snacks", "pack", 35m, 42m),
                Item("GR104", "Salted peanuts", "Grocery", "Snacks", "pack", 45m, 20m),
                Item("GR105", "Fresh apples", "Grocery", "Produce", "kg", 185m, 25m, true),
                Item("GR106", "Bananas", "Grocery", "Produce", "piece", 8m, 60m),
                Item("GR107", "Milk · 500 ml", "Grocery", "Dairy", "pack", 32m, 22m),
                Item("SV101", "Haircut", "Services", "Appointments", "visit", 350m, null),
                Item("SV102", "Consultation", "Services", "Appointments", "visit", 600m, null),
                Item("SV103", "Express styling", "Services", "Appointments", "visit", 250m, null),
                Item("SV104", "Hair oil · 100 ml", "Services", "Products", "bottle", 329m, 12m),
            };
        }

        private static Product Item(string sku, string name, string shop, string category, string unit,
            decimal price, decimal? stock, bool measured = false)
        {
            return new Product { Sku = sku, Name = name, Shop = shop, Category = category,
                Unit = unit, Price = price, Stock = stock, Measured = measured };
        }
    }
}
