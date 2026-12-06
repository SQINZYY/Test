using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Halcyon
{
    /// <summary>Dark dialog base: title bar, colours, fonts.</summary>
    internal class DarkForm : Form
    {
        protected readonly Func<int, int> S;

        protected DarkForm(Func<int, int> scale)
        {
            S = scale;
            BackColor = Theme.Bar;
            ForeColor = Theme.Text;
            Font = new Font("Segoe UI", 10f);
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.CenterParent;
            ShowInTaskbar = false;
            MinimizeBox = false;
            KeyPreview = true;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Theme.DarkTitleBar(Handle);
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Escape) Close();
        }

        protected static Button DarkButton(string text, bool primary = false)
        {
            var b = new Button
            {
                Text = text,
                FlatStyle = FlatStyle.Flat,
                BackColor = primary ? Theme.Accent : Theme.Hover,
                ForeColor = primary ? Theme.AccentInk : Theme.Text,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Padding = new Padding(10, 4, 10, 4),
                Cursor = Cursors.Hand,
                UseVisualStyleBackColor = false,
            };
            b.FlatAppearance.BorderSize = 0;
            if (primary) b.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            return b;
        }

        protected static Label Caption(string text) => new Label
        {
            Text = text.ToUpperInvariant(),
            ForeColor = Theme.Muted,
            Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
            AutoSize = true,
            Margin = new Padding(0, 14, 0, 4),
        };

        protected static ComboBox DarkCombo(IEnumerable<string> items, int selected, int width)
        {
            var c = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat, BackColor = Theme.Field, ForeColor = Theme.Text, Width = width };
            c.Items.AddRange(items.Cast<object>().ToArray());
            c.SelectedIndex = Math.Max(0, selected);
            return c;
        }
    }

    internal sealed class SettingsForm : DarkForm
    {
        private readonly ComboBox engine, breaks;
        private readonly CheckBox trackers, restore;

        public SettingsForm(Settings current, int blocklistSize, Func<int, int> scale) : base(scale)
        {
            Text = "Settings – Halcyon";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            ClientSize = new Size(S(460), S(440));

            var col = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(S(22), S(8), S(22), S(8)), AutoScroll = true };
            col.Controls.Add(Caption("Search engine"));
            engine = DarkCombo(Web.Engines.Select(e => e.Name), Array.FindIndex(Web.Engines, e => e.Key == current.Engine), S(300));
            col.Controls.Add(engine);

            col.Controls.Add(Caption("Break reminder"));
            breaks = DarkCombo(Settings.BreakChoices.Select(m => m == 0 ? "Off" : $"After {m} minutes of browsing"),
                Array.IndexOf(Settings.BreakChoices, current.BreakMinutes), S(300));
            col.Controls.Add(breaks);
            col.Controls.Add(new Label
            {
                Text = "Only time you actively use Halcyon counts. Five minutes away from the computer resets the timer.",
                ForeColor = Theme.Muted, AutoSize = true, MaximumSize = new Size(S(410), 0), Margin = new Padding(0, 6, 0, 0),
            });

            col.Controls.Add(Caption("Privacy"));
            trackers = new CheckBox { Text = $"Block trackers && ads ({blocklistSize} known domains)", Checked = current.BlockTrackers, AutoSize = true, ForeColor = Theme.Text };
            restore = new CheckBox { Text = "Reopen my tabs when Halcyon starts", Checked = current.RestoreTabs, AutoSize = true, ForeColor = Theme.Text, Margin = new Padding(3, 8, 3, 3) };
            col.Controls.Add(trackers);
            col.Controls.Add(restore);
            var clear = DarkButton("Clear browsing data…");
            clear.Margin = new Padding(0, S(14), 0, 0);
            clear.Click += async (s, e) => await ConfirmClearAsync(clear);
            col.Controls.Add(clear);

            var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, FlowDirection = FlowDirection.RightToLeft, Height = S(56), Padding = new Padding(S(16), S(10), S(16), S(10)), BackColor = Theme.Bg };
            var save = DarkButton("Save", true);
            save.DialogResult = DialogResult.OK;
            var cancel = DarkButton("Cancel");
            cancel.DialogResult = DialogResult.Cancel;
            buttons.Controls.Add(save);
            buttons.Controls.Add(cancel);
            AcceptButton = save;
            CancelButton = cancel;
            Controls.Add(col);
            Controls.Add(buttons);
        }

        public event Func<Task> ClearData;

        public string Engine => Web.Engines[Math.Max(0, engine.SelectedIndex)].Key;
        public int BreakMinutes => Settings.BreakChoices[Math.Max(0, breaks.SelectedIndex)];
        public bool BlockTrackers => trackers.Checked;
        public bool RestoreTabs => restore.Checked;

        private async Task ConfirmClearAsync(Button button)
        {
            var answer = MessageBox.Show(this,
                "Cookies, cache, site data and history will be deleted. You will be signed out of websites, " +
                "and the start page goes back to its default speed dial. Bookmarks are kept.",
                "Clear browsing data?", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning);
            if (answer != DialogResult.OK || ClearData == null) return;
            button.Enabled = false;
            button.Text = "Clearing…";
            try
            {
                await ClearData();
                button.Text = "Browsing data cleared";
            }
            catch (Exception ex)
            {
                button.Enabled = true;
                button.Text = "Clear browsing data…";
                MessageBox.Show(this, "Could not clear all data: " + ex.Message, "Halcyon", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    internal sealed class HistoryForm : DarkForm
    {
        private readonly Store store;
        private readonly TextBox search;
        private readonly ListView list;

        public HistoryForm(Store store, Func<int, int> scale) : base(scale)
        {
            this.store = store;
            Text = "History – Halcyon";
            ClientSize = new Size(S(760), S(540));
            MinimumSize = new Size(S(480), S(320));

            search = new TextBox { Dock = DockStyle.Top, BackColor = Theme.Field, ForeColor = Theme.Text, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 11f) };
            search.TextChanged += (s, e) => Fill();
            var searchBox = new Panel { Dock = DockStyle.Top, Height = S(52), Padding = new Padding(S(16), S(12), S(16), S(8)) };
            searchBox.Controls.Add(search);
            var hint = new Label { Text = "Search history", ForeColor = Theme.Muted, Dock = DockStyle.Top, Height = S(22), Padding = new Padding(S(16), S(4), 0, 0) };

            list = new ListView
            {
                Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, HeaderStyle = ColumnHeaderStyle.None,
                BackColor = Theme.Bg, ForeColor = Theme.Text, BorderStyle = BorderStyle.None, MultiSelect = true, HideSelection = false,
            };
            list.Columns.Add("Title", S(330));
            list.Columns.Add("Address", S(260));
            list.Columns.Add("When", S(130));
            list.DoubleClick += (s, e) => Open(false);
            list.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Delete) DeleteSelected();
                if (e.KeyCode == Keys.Enter) Open(e.Control);
            };

            var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, FlowDirection = FlowDirection.RightToLeft, Height = S(56), Padding = new Padding(S(16), S(10), S(16), S(10)), BackColor = Theme.Bar };
            var open = DarkButton("Open", true);
            open.Click += (s, e) => Open(false);
            var openNew = DarkButton("Open in new tab");
            openNew.Click += (s, e) => Open(true);
            var delete = DarkButton("Delete");
            delete.Click += (s, e) => DeleteSelected();
            var clear = DarkButton("Clear all…");
            clear.Click += (s, e) =>
            {
                if (MessageBox.Show(this, "Delete the whole browsing history?", "Halcyon", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
                store.ClearHistory();
                Fill();
            };
            buttons.Controls.AddRange(new Control[] { open, openNew, delete, clear });

            Controls.Add(list);
            Controls.Add(buttons);
            Controls.Add(searchBox);
            Controls.Add(hint);
            Fill();
        }

        public string SelectedUrl { get; private set; }
        public bool OpenInNewTab { get; private set; }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            search.Focus();
        }

        private void Fill()
        {
            var q = search.Text.Trim();
            var items = store.History
                .Where(h => q.Length == 0 || (h.Title ?? "").IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0 || h.Url.IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0)
                .Take(800)
                .Select(h => new ListViewItem(new[] { string.IsNullOrEmpty(h.Title) ? Web.Display(h.Url) : h.Title, h.Url, When(h.LocalTime) }) { Tag = h })
                .ToArray();
            list.BeginUpdate();
            list.Items.Clear();
            list.Items.AddRange(items);
            list.EndUpdate();
        }

        private static string When(DateTime t)
        {
            var today = DateTime.Today;
            if (t >= today) return "Today " + t.ToShortTimeString();
            if (t >= today.AddDays(-1)) return "Yesterday " + t.ToShortTimeString();
            return t.ToShortDateString();
        }

        private void Open(bool newTab)
        {
            if (list.SelectedItems.Count == 0) return;
            SelectedUrl = ((Entry)list.SelectedItems[0].Tag).Url;
            OpenInNewTab = newTab;
            DialogResult = DialogResult.OK;
            Close();
        }

        private void DeleteSelected()
        {
            foreach (ListViewItem item in list.SelectedItems) store.RemoveHistory((Entry)item.Tag);
            store.FlushHistory();
            Fill();
        }
    }
}
