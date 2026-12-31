using System;
using System.Drawing;
using System.Drawing.Printing;
using System.Linq;
using System.Windows.Forms;

namespace SmbPos
{
    internal static class ReceiptPrinting
    {
        public static void Print(IWin32Window owner, Receipt receipt, bool thermal)
        {
            using (var document = new PrintDocument())
            using (var dialog = new PrintDialog { Document = document, UseEXDialog = true })
            {
                document.DocumentName = receipt.Number;
                if (dialog.ShowDialog(owner) != DialogResult.OK) return;
                if (thermal)
                {
                    document.DefaultPageSettings.PaperSize = new PaperSize("80 mm receipt", 315,
                        Math.Max(420, 250 + receipt.Lines.Count * 52));
                    document.DefaultPageSettings.Margins = new Margins(12, 12, 14, 14);
                }
                else
                {
                    var a4 = document.PrinterSettings.PaperSizes.Cast<PaperSize>().FirstOrDefault(s => s.Kind == PaperKind.A4);
                    document.DefaultPageSettings.PaperSize = a4 ?? new PaperSize("A4", 827, 1169);
                    document.DefaultPageSettings.Margins = new Margins(42, 42, 45, 45);
                }
                int lineIndex = 0;
                document.PrintPage += (sender, arguments) => Draw(arguments, receipt, ref lineIndex);
                document.Print();
            }
        }

        private static void Draw(PrintPageEventArgs args, Receipt receipt, ref int lineIndex)
        {
            using (var title = new Font("Segoe UI", 15, FontStyle.Bold))
            using (var text = new Font("Segoe UI", 9))
            {
                var bounds = args.MarginBounds;
                var graphics = args.Graphics;
                float y = bounds.Top;
                Action<string, Font, float> write = (value, font, height) => {
                    graphics.DrawString(value, font, Brushes.Black, new RectangleF(bounds.Left, y, bounds.Width, height));
                    y += height;
                };
                write(receipt.SaleId == null ? "SMB POS · Demo receipt" :
                    receipt.SourceReceipt == null ? "SMB POS · Receipt" : "SMB POS · Return receipt", title, 28);
                write(receipt.Shop + "  |  " + receipt.Created.ToString("dd MMM yyyy HH:mm"), text, 22);
                write(receipt.Number, text, 34);
                if (receipt.SourceReceipt != null) write("Original sale " + receipt.SourceReceipt, text, 34);
                while (lineIndex < receipt.Lines.Count && y + 40 < bounds.Bottom)
                {
                    var line = receipt.Lines[lineIndex++];
                    write(line.Name, text, 19);
                    write(line.Quantity.ToString("0.###") + " " + line.Unit + " × " + Checkout.Money(line.Price) +
                        "  =  " + Checkout.Money(line.Total), text, 21);
                }
                if (lineIndex < receipt.Lines.Count || y + 120 > bounds.Bottom)
                {
                    args.HasMorePages = true;
                    return;
                }
                write("Total  " + Checkout.Money(receipt.Total), title, 30);
                write("Cash  " + Checkout.Money(receipt.Cash) + "  |  UPI  " + Checkout.Money(receipt.Upi), text, 38);
                if (receipt.Discount > 0) write("Discount  " + Checkout.Money(receipt.Discount), text, 18);
                if (receipt.Due > 0) write("Balance due  " + Checkout.Money(receipt.Due), text, 18);
                write(receipt.SaleId == null ? "Training transaction" :
                    (receipt.CustomerName ?? "Walk-in") + "  ·  " + receipt.OperatorName, text, 20);
            }
        }
    }
}
