using System;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace SmbPos
{
    internal sealed class RegisterSetupForm : Form
    {
        private readonly RegisterStore store;
        private readonly TextBox api = new TextBox();
        private readonly TextBox username = new TextBox();
        private readonly TextBox password = new TextBox { UseSystemPasswordChar = true };
        private readonly ComboBox branches = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
        private readonly ComboBox operators = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
        private readonly TextBox name = new TextBox { Text = "Register 1", MaxLength = 80 };
        private readonly TextBox pin = new TextBox { UseSystemPasswordChar = true, MaxLength = 6 };
        private readonly TextBox supervisorPin = new TextBox { UseSystemPasswordChar = true, MaxLength = 6, Enabled = false };
        private readonly Button signIn = new Button { Text = "Sign in and load branches", AutoSize = true };
        private readonly Button pair = new Button { Text = "Authorize this register", AutoSize = true, Enabled = false };
        private readonly Label status = new Label { AutoSize = true, ForeColor = Color.Maroon, MaximumSize = new Size(450, 0) };
        private PosLogin login;
        private string server;
        private int operatorRequest;
        public RegisterState Result { get; private set; }

        public RegisterSetupForm(RegisterStore store, string apiAddress)
        {
            this.store = store;
            api.Text = apiAddress;
            Text = "Authorize Windows register";
            ClientSize = new Size(480, 555);
            StartPosition = FormStartPosition.CenterParent;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MinimizeBox = MaximizeBox = false;
            Font = new Font("Segoe UI", 10);
            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(14), AutoScroll = true };
            Controls.Add(layout);
            AddField(layout, "SMB backend API address", api);
            AddField(layout, "Owner or branch manager username", username);
            AddField(layout, "Password", password);
            layout.Controls.Add(signIn);
            AddField(layout, "Branch", branches);
            AddField(layout, "Cashier or manager assigned to this register", operators);
            AddField(layout, "Register name", name);
            AddField(layout, "Operator's six-digit offline PIN", pin);
            AddField(layout, "Manager's six-digit override PIN (for a cashier register)", supervisorPin);
            layout.Controls.Add(pair);
            layout.Controls.Add(status);
            signIn.Click += SignIn;
            branches.SelectedIndexChanged += LoadOperators;
            operators.SelectedIndexChanged += (sender, args) => {
                var selected = operators.SelectedItem as PosOperator;
                pair.Enabled = selected != null;
                supervisorPin.Enabled = selected != null && selected.Role == "staff";
                if (!supervisorPin.Enabled) supervisorPin.Clear();
            };
            pair.Click += Pair;
        }

        private static void AddField(TableLayoutPanel layout, string label, Control input)
        {
            layout.Controls.Add(new Label { Text = label, AutoSize = true });
            input.Dock = DockStyle.Top;
            input.AccessibleName = label;
            layout.Controls.Add(input);
        }

        private async void SignIn(object sender, EventArgs args)
        {
            signIn.Enabled = false;
            pair.Enabled = false;
            status.Text = "";
            branches.Items.Clear();
            operators.Items.Clear();
            try
            {
                server = RegisterApi.BaseUrl(api.Text);
                login = await RegisterApi.Request<PosLogin>(server, "/auth/login", null,
                    new { username = username.Text.Trim(), password = password.Text });
                if (login.User.Role != "owner" && login.User.Role != "manager")
                    throw new InvalidOperationException("An organization owner or branch manager must authorize the register.");
                var found = await RegisterApi.Request<PosBranch[]>(server, "/branches/" + Uri.EscapeDataString(login.User.TenantId), login.Token);
                branches.Items.AddRange(found.Where(branch => login.User.Role == "owner" || branch.Id == login.User.BranchId).ToArray());
                if (branches.Items.Count > 0) branches.SelectedIndex = 0;
                else status.Text = "No branches are available for this account.";
                password.Clear();
            }
            catch (Exception error) { status.Text = error.Message; }
            finally { signIn.Enabled = true; }
        }

        private async void LoadOperators(object sender, EventArgs args)
        {
            int request = ++operatorRequest;
            operators.Items.Clear();
            var branch = branches.SelectedItem as PosBranch;
            if (branch == null) return;
            try
            {
                var found = await RegisterApi.Request<PosOperator[]>(server, "/pos/branches/" +
                    Uri.EscapeDataString(branch.Id) + "/operators", login.Token);
                if (IsDisposed || request != operatorRequest) return;
                operators.Items.AddRange(found);
                if (found.Length > 0) operators.SelectedIndex = 0;
            }
            catch (Exception error) { if (!IsDisposed && request == operatorRequest) status.Text = error.Message; }
        }

        private async void Pair(object sender, EventArgs args)
        {
            var branch = branches.SelectedItem as PosBranch;
            var person = operators.SelectedItem as PosOperator;
            string pinValue = pin.Text;
            string approvalPin = supervisorPin.Text;
            if (branch == null || person == null || name.Text.Trim().Length == 0 ||
                !ValidPin(pinValue))
            {
                status.Text = "Enter a register name and a six-digit PIN.";
                return;
            }
            if (person.Role == "staff" && (!ValidPin(approvalPin) || approvalPin == pinValue))
            {
                status.Text = "The manager must set a separate six-digit override PIN.";
                return;
            }
            pair.Enabled = signIn.Enabled = branches.Enabled = operators.Enabled = false;
            status.Text = "Authorizing and downloading the branch catalog…";
            try
            {
                var details = await RegisterApi.Request<PosPair>(server, "/pos/branches/" +
                    Uri.EscapeDataString(branch.Id) + "/registers", login.Token,
                    new { name = name.Text.Trim(), operatorId = person.Id });
                var state = new RegisterState {
                    Api = server, Token = details.Token,
                    AppliedSaleIds = new System.Collections.Generic.List<string>(),
                    AttemptedSaleIds = new System.Collections.Generic.List<string>(),
                    Returns = new System.Collections.Generic.List<TillReturn>(),
                    StockReports = new System.Collections.Generic.List<TillStockReport>(),
                    ClosedShifts = new System.Collections.Generic.List<PosShift>()
                };
                state.SetPin(pinValue);
                if (person.Role == "staff") state.SetPin(approvalPin, true);
                state.Snapshot = await RegisterApi.Snapshot(state);
                SnapshotValidator.Validate(state.Snapshot);
                store.Save(state);
                Result = state;
                DialogResult = DialogResult.OK;
            }
            catch (Exception error) { status.Text = error.Message; }
            finally { pair.Enabled = signIn.Enabled = branches.Enabled = operators.Enabled = true; }
        }

        private static bool ValidPin(string value)
        {
            return value.Length == 6 && value.All(character => character >= '0' && character <= '9');
        }

        public static bool Unlock(IWin32Window owner, RegisterState state, string text, bool supervisor = false)
        {
            using (var dialog = new Form {
                Text = "Unlock " + state.Snapshot.RegisterName, ClientSize = new Size(345, 170),
                FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false,
                StartPosition = owner == null ? FormStartPosition.CenterScreen : FormStartPosition.CenterParent,
                Font = new Font("Segoe UI", 10)
            })
            {
                var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(13) };
                var input = new TextBox { UseSystemPasswordChar = true, MaxLength = 6 };
                AddField(layout, text, input);
                var confirm = new Button { Text = "Verify PIN", AutoSize = true };
                var status = new Label { AutoSize = true, ForeColor = Color.Maroon };
                layout.Controls.Add(confirm);
                layout.Controls.Add(status);
                dialog.Controls.Add(layout);
                dialog.AcceptButton = confirm;
                int failures = 0;
                var delay = new Timer();
                delay.Tick += (sender, args) => { delay.Stop(); confirm.Enabled = true; status.Text = ""; };
                confirm.Click += (sender, args) => {
                    if (state.CheckPin(input.Text, supervisor)) dialog.DialogResult = DialogResult.OK;
                    else
                    {
                        failures++;
                        input.Clear();
                        status.Text = "Wrong PIN. Wait before trying again.";
                        confirm.Enabled = false;
                        delay.Interval = Math.Min(30000, failures * 2000);
                        delay.Start();
                    }
                };
                try { return dialog.ShowDialog(owner) == DialogResult.OK; }
                finally { delay.Dispose(); }
            }
        }
    }
}
