namespace CurateDS.Api;

internal static class PublicationFailure
{
    // Provider timeouts can also throw OperationCanceledException while the caller is still active.
    internal static bool CanRecover(Exception error, CancellationToken caller) =>
        error is not (OutOfMemoryException or StackOverflowException or AccessViolationException) &&
        !(error is OperationCanceledException && caller.IsCancellationRequested);
}
