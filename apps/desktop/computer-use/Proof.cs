using System;
using System.Text;
using System.IO;
namespace OrbitComputer;

// This mode has no access to input, display, app settings or user files.
internal static class Proof
{
  private sealed class Fake : ISurface
  {
    internal string Value = "";
    internal int Count;
    internal Action<int>? After;
    private void Tick() { Count++; After?.Invoke(Count); }
    public void Observe() => Tick();
    public void Point() => Tick();
    public void Click() => Tick();
    public void Insert(Rune value) { Value += value.ToString(); Tick(); }
    public string Read() => Value;
  }
  private static bool Denied(string text)
  {
    try { Job.Parse(text); return false; } catch { return true; }
  }
  internal static int Run()
  {
    const string sample = "{\"version\":1,\"operation\":\"compose\",\"orbi\":\"Luna\",\"text\":\"Olá\\r\\n🌙\"}";
    var doc = Job.Parse(sample);
    if (!Denied(sample.Replace("compose", "run")) || !Denied(sample.Replace("Olá", "\\u0000")) ||
      !Denied(sample.Replace("\"version\":1", "\"version\":1,\"other\":true")) ||
      !Denied(sample.Replace("\"version\":1", "\"version\":1,\"version\":1"))) return 10;
    var fake = new Fake();
    var lease = new Lease();
    lease.Compose(fake, doc, _ => { });
    if (fake.Value != "Olá\n🌙") return 11;
    try { lease.Compose(new Fake(), doc, _ => { }); return 12; } catch (OperationCanceledException) { }
    for (int n = 0; n < 8; n++)
    {
      var token = new Lease();
      var surface = new Fake { After = i => { if (i == n) token.Stop(); } };
      if (n == 0) token.Stop();
      try { token.Compose(surface, doc, _ => { }); return 20 + n; } catch (OperationCanceledException) { }
      if (surface.Count != n) return 30 + n;
    }
    var nonempty = new Fake { Value = "prior" };
    try { new Lease().Compose(nonempty, doc, _ => { }); return 40; } catch (InvalidOperationException) { }
    if (nonempty.Count != 1 || nonempty.Value != "prior") return 41;
    // Use only an isolated temporary directory with invented identities.
    var root = Directory.CreateTempSubdirectory("orbit-proof-");
    try
    {
      var permission = new Permission(root.FullName, "test-pc", "test-user");
      if (permission.Enabled) return 50;
      permission.Set(true);
      var reopened = new Permission(root.FullName, "test-pc", "test-user");
      if (!reopened.Enabled) return 51;
      if (new Permission(root.FullName, "other-pc", "test-user").Enabled ||
         new Permission(root.FullName, "test-pc", "other-user").Enabled) return 52;
      reopened.Set(false);
      if (permission.Enabled) return 53;
    }
    finally
    {
      File.Delete(Path.Combine(root.FullName, "permission-v1.txt"));
      root.Delete();
    }
    return 0;
  }
}
