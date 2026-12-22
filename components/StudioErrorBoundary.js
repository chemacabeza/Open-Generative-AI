'use client';

import { Component } from 'react';

// Contains a render crash to the studio that caused it. Without this, an
// exception in any one studio (for example a bundled package receiving an
// unexpected API response) unmounts the whole shell and shows Next.js's
// "Application error" page, taking the sidebar and every other studio down.
export default class StudioErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.handleRetry = this.handleRetry.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`Studio "${this.props.name}" crashed:`, error, info?.componentStack);
    // Studios like Design Agent hide the shell's header and sidebar and draw
    // their own; once they crash, the shell must bring its navigation back.
    this.props.onCrash?.();
  }

  handleRetry() {
    this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;

    const { copy = {} } = this.props;
    return (
      <div role="alert" className="h-full w-full flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
          <h2 className="text-base font-bold text-white">{copy.title || 'This studio ran into a problem'}</h2>
          <p className="mt-2 text-sm text-white/60">
            {copy.message || 'Something went wrong while loading this studio. The other studios still work.'}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="mt-5 px-4 py-2 rounded-lg bg-white text-black text-sm font-bold hover:bg-white/90 transition-colors"
          >
            {copy.retry || 'Try again'}
          </button>
        </div>
      </div>
    );
  }
}
