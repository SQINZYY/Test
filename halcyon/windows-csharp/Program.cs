using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

namespace Halcyon
{
    internal static class Program
    {
        /// <summary>Halcyon.exe [url …] – opens the given addresses in new tabs.</summary>
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) =>
                MessageBox.Show("Something went wrong:\n\n" + e.Exception.Message, "Halcyon", MessageBoxButtons.OK, MessageBoxIcon.Error);

            var store = new Store();
            Blocklist blocklist;
            using (var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("blocklist.txt"))
            using (var reader = new StreamReader(res))
                blocklist = Blocklist.Load(reader);

            Application.Run(new MainForm(store, blocklist, args));
        }
    }
}
