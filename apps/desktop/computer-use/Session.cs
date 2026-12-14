using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;

namespace OrbitComputer;

// The only interchange is a local, user-selected document. No URLs, command lines, privileged keys or coordinates.
internal sealed record Job(int version, string operation, string orbi, string text)
{
  internal static Job Parse(string json)
  {
    if (json.Length > 65536) throw new InvalidDataException();
    using var doc = JsonDocument.Parse(json);
    var keys = new HashSet<string>();
    foreach (var pair in doc.RootElement.EnumerateObject())
      if (!keys.Add(pair.Name)) throw new InvalidDataException();
    var job = JsonSerializer.Deserialize<Job>(json, new JsonSerializerOptions
    {
      UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    });
    if (job is null || job.version != 1 || job.operation != "compose" ||
        string.IsNullOrWhiteSpace(job.orbi) || job.orbi.Length > 80 || job.orbi.Any(char.IsControl) ||
        string.IsNullOrWhiteSpace(job.text) || job.text.Length > 8000 ||
        job.text.Any(c => char.IsControl(c) && c != '\n' && c != '\r' && c != '\t') ||
        (job.orbi + job.text).Any(c => char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format))
      throw new InvalidDataException();
    return job with { text = Normalize(job.text) };
  }
  internal static string Normalize(string value) => value.ReplaceLineEndings("\n").Replace("\t", "    ");
}
internal interface ISurface
{
  void Observe();
  void Point();
  void Click();
  void Insert(Rune value);
  string Read();
}
internal sealed class Lease
{
  private int open = 1;
  internal bool Active => Volatile.Read(ref open) != 0;
  internal void Stop() => Interlocked.Exchange(ref open, 0);
  internal void Check()
  {
    if (Volatile.Read(ref open) == 0) throw new OperationCanceledException();
  }
  internal void Compose(ISurface target, Job job, Action<int> progress)
  {
    try
    {
      Check(); target.Observe();
      Check(); if (target.Read() != "") throw new InvalidOperationException("Selecione um documento vazio.");
      Check(); target.Point();
      Check(); target.Click();
      Check(); if (target.Read() != "") throw new InvalidOperationException("O documento mudou.");
      int n = 0;
      foreach (var rune in job.text.EnumerateRunes())
      {
        Check(); target.Insert(rune);
        n += rune.Utf16SequenceLength;
        if (n % 32 == 0) progress(n);
      }
      Check();
      if (target.Read() != job.text) throw new InvalidOperationException("Resultado não conferido. Revise o texto antes de salvar.");
      Check(); progress(job.text.Length);
    }
    finally { Stop(); }
  }
}
internal sealed class Permission(string directory, string machine, string user)
{
  private string FileName => Path.Combine(directory, "permission-v1.txt");
  private string Scope => "v1|notepad.compose|" + machine + "|" + user;
  internal bool Enabled
  {
    get
    {
      try { return user.Length > 0 && machine.Length > 0 && File.Exists(FileName) && File.ReadAllText(FileName) == Scope; }
      catch { return false; }
    }
  }
  internal void Set(bool on)
  {
    if (on)
    {
      if (user.Length == 0 || machine.Length == 0) throw new IOException();
      Directory.CreateDirectory(directory);
      File.WriteAllText(FileName, Scope);
    }
    else if (File.Exists(FileName)) File.Delete(FileName);
    if (on != Enabled) throw new IOException();
  }
}
internal static class Consent
{
  private static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cyryx", "OrbitComputer");
  private static readonly Permission Grant = new(Root, Environment.MachineName,
      System.Security.Principal.WindowsIdentity.GetCurrent().User?.Value ?? "");
  internal static bool Enabled => Grant.Enabled;
  internal static void Set(bool on) => Grant.Set(on);
}
